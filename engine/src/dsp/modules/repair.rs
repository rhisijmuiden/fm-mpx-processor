//! Repair at the input: declipper and noise gate.

use crate::config::{DeclipperConfig, NoiseGateConfig};
use crate::dsp::dynamics::{coef_ms, db_to_lin, lin_to_db};

// ------------------------------------------------------------------ declipper

/// Samples of look-ahead. A clipped run must end within this window to be rebuilt.
const DC_DELAY: usize = 64;
const DC_RING: usize = 128;
/// Longest run of clipped samples that is rebuilt (1 ms at 48 kHz).
const DC_MAX_RUN: usize = 48;

/// One channel of the declipper.
///
/// A run of two or more consecutive samples close to the recent peak level, with
/// the same sign, is treated as a clipped plateau. Once the run has ended (and one
/// more sample is known) the run is replaced by a cubic through the two samples
/// on either side, which is the textbook way to rebuild a flattened peak. The
/// rebuilt peak never drops below the clipped value and never rises more than
/// `max_restore_db` above it. Output is delayed by `DC_DELAY` samples.
struct DeclipChannel {
    ring: [f32; DC_RING],
    w: usize,
    /// Slow peak tracker (the level clipping happens at).
    peak: f32,
    peak_rel: f32,
    run_start: Option<usize>,
    run_sign: f32,
    run_len: usize,
    pending: Option<(usize, usize)>,
}

impl DeclipChannel {
    fn new() -> Self {
        Self {
            ring: [0.0; DC_RING],
            w: 0,
            peak: 0.0,
            peak_rel: 1.0 - (-1.0 / (3.0 * 48_000.0f32)).exp(),
            run_start: None,
            run_sign: 0.0,
            run_len: 0,
            pending: None,
        }
    }

    #[inline]
    fn at(&self, abs: usize) -> f32 {
        self.ring[abs % DC_RING]
    }

    fn rebuild(&mut self, start: usize, len: usize, max_gain: f32) -> bool {
        // Points at t = -2, -1 (before the run) and t = len, len + 1 (after it).
        let ts = [-2.0f32, -1.0, len as f32, len as f32 + 1.0];
        let ys = [self.at(start + DC_RING - 2), self.at(start + DC_RING - 1), self.at(start + len), self.at(start + len + 1)];
        let clip = (0..len).map(|i| self.at(start + i).abs()).fold(0.0f32, f32::max);
        let limit = clip * max_gain;
        for i in 0..len {
            let t = i as f32;
            let mut y = 0.0;
            for j in 0..4 {
                let mut l = 1.0;
                for k in 0..4 {
                    if k != j {
                        l *= (t - ts[k]) / (ts[j] - ts[k]);
                    }
                }
                y += ys[j] * l;
            }
            let orig = self.at(start + i);
            // Keep the sign of the plateau, never go below it and never too far above it.
            let mag = (y * orig.signum()).clamp(orig.abs(), limit.max(orig.abs()));
            self.ring[(start + i) % DC_RING] = mag * orig.signum();
        }
        true
    }

    /// Push one sample, return the delayed (possibly rebuilt) sample. Counts rebuilt runs.
    #[inline]
    fn process(&mut self, x: f32, threshold: f32, max_gain: f32, runs: &mut u32) -> f32 {
        let n = self.w;
        self.ring[n % DC_RING] = x;
        let a = x.abs();
        self.peak = if a > self.peak { a } else { self.peak + (a - self.peak) * self.peak_rel };
        // A pending run needs one sample after it: that is this one.
        if let Some((s, len)) = self.pending.take() {
            if self.rebuild(s, len, max_gain) {
                *runs += 1;
            }
        }
        let level = self.peak * threshold;
        let clipped = self.peak > 0.03 && a >= level;
        match (clipped, self.run_start) {
            (true, Some(_)) if x.signum() == self.run_sign => {
                self.run_len += 1;
                if self.run_len > DC_MAX_RUN {
                    self.run_start = None; // too long: real sustained level, not clipping
                }
            }
            (true, _) => {
                self.run_start = Some(n);
                self.run_sign = x.signum();
                self.run_len = 1;
            }
            (false, Some(s)) => {
                if self.run_len >= 2 && n >= s + self.run_len && s >= 2 {
                    self.pending = Some((s, self.run_len));
                }
                self.run_start = None;
            }
            (false, None) => {}
        }
        self.w = n + 1;
        if n < DC_DELAY {
            0.0
        } else {
            self.at(n - DC_DELAY)
        }
    }
}

pub struct Declipper {
    ch: [DeclipChannel; 2],
    threshold: f32,
    max_gain: f32,
    runs: u32,
}

impl Declipper {
    pub fn new(cfg: &DeclipperConfig) -> Self {
        let mut d = Self { ch: [DeclipChannel::new(), DeclipChannel::new()], threshold: 0.97, max_gain: 2.0, runs: 0 };
        d.set_config(cfg);
        d
    }

    pub fn set_config(&mut self, cfg: &DeclipperConfig) {
        self.threshold = cfg.threshold;
        self.max_gain = db_to_lin(cfg.max_restore_db);
    }

    pub fn latency(&self) -> usize {
        DC_DELAY
    }

    pub fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        let (t, g) = (self.threshold, self.max_gain);
        for i in 0..l.len() {
            l[i] = self.ch[0].process(l[i], t, g, &mut self.runs);
            r[i] = self.ch[1].process(r[i], t, g, &mut self.runs);
        }
    }

    pub fn take_runs(&mut self) -> u32 {
        std::mem::take(&mut self.runs)
    }
}

// ------------------------------------------------------------------ noise gate

/// Wideband stereo-linked noise gate with hold and a limited range (so it ducks
/// background noise instead of cutting to silence).
pub struct NoiseGate {
    fs: f32,
    env: f32,
    env_rel: f32,
    open_lvl: f32,
    close_lvl: f32,
    floor: f32,
    att: f32,
    rel: f32,
    hold: u32,
    hold_left: u32,
    gain: f32,
}

impl NoiseGate {
    pub fn new(fs: f32, cfg: &NoiseGateConfig) -> Self {
        let mut g = Self {
            fs,
            env: 0.0,
            env_rel: coef_ms(20.0, fs),
            open_lvl: 0.0,
            close_lvl: 0.0,
            floor: 0.0,
            att: 0.0,
            rel: 0.0,
            hold: 0,
            hold_left: 0,
            gain: 1.0,
        };
        g.set_config(cfg);
        g
    }

    pub fn set_config(&mut self, cfg: &NoiseGateConfig) {
        self.open_lvl = db_to_lin(cfg.threshold_db);
        self.close_lvl = db_to_lin(cfg.threshold_db - 3.0); // hysteresis
        self.floor = db_to_lin(-cfg.range_db);
        self.att = coef_ms(cfg.attack_ms, self.fs);
        self.rel = coef_ms(cfg.release_ms, self.fs);
        self.hold = (cfg.hold_ms * 0.001 * self.fs) as u32;
    }

    pub fn gain_db(&self) -> f32 {
        lin_to_db(self.gain)
    }

    pub fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        for i in 0..l.len() {
            let a = l[i].abs().max(r[i].abs());
            self.env = if a > self.env { a } else { self.env + (a - self.env) * self.env_rel };
            if self.env >= self.open_lvl {
                self.hold_left = self.hold;
            } else if self.env < self.close_lvl && self.hold_left > 0 {
                self.hold_left -= 1;
            }
            let open = self.env >= self.close_lvl || self.hold_left > 0;
            let target = if open { 1.0 } else { self.floor };
            let k = if target > self.gain { self.att } else { self.rel };
            self.gain += (target - self.gain) * k;
            l[i] *= self.gain;
            r[i] *= self.gain;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn declipper_rebuilds_a_flattened_sine() {
        let mut d = Declipper::new(&DeclipperConfig { enabled: true, threshold: 0.97, max_restore_db: 6.0 });
        let n = 4800;
        let src: Vec<f32> = (0..n).map(|i| (2.0 * std::f32::consts::PI * 1000.0 * i as f32 / 48_000.0).sin()).collect();
        let clipped: Vec<f32> = src.iter().map(|v| v.clamp(-0.8, 0.8)).collect();
        let mut l = clipped.clone();
        let mut r = clipped.clone();
        for c in 0..n / 240 {
            d.process(&mut l[c * 240..(c + 1) * 240], &mut r[c * 240..(c + 1) * 240]);
        }
        // Compare the second half (after the peak tracker settled), aligned by the delay.
        let err = |a: &[f32]| -> f32 {
            (n / 2..n - DC_DELAY).map(|i| (a[i + DC_DELAY] - src[i]).powi(2)).sum::<f32>()
        };
        let before: f32 = (n / 2..n - DC_DELAY).map(|i| (clipped[i] - src[i]).powi(2)).sum();
        assert!(err(&l) < before * 0.5, "declipped error {} vs clipped {}", err(&l), before);
        assert!(d.take_runs() > 0);
    }

    #[test]
    fn declipper_leaves_clean_audio_alone() {
        let mut d = Declipper::new(&DeclipperConfig::default());
        let src: Vec<f32> = (0..9600).map(|i| 0.5 * (2.0 * std::f32::consts::PI * 1000.0 * i as f32 / 48_000.0).sin()).collect();
        let mut l = src.clone();
        let mut r = src.clone();
        for c in 0..40 {
            d.process(&mut l[c * 240..(c + 1) * 240], &mut r[c * 240..(c + 1) * 240]);
        }
        let max_dev = (4800..9600 - DC_DELAY).map(|i| (l[i + DC_DELAY] - src[i]).abs()).fold(0.0f32, f32::max);
        assert!(max_dev < 0.02, "clean sine changed by {max_dev}");
    }

    #[test]
    fn gate_ducks_quiet_noise() {
        let mut g = NoiseGate::new(48_000.0, &NoiseGateConfig { enabled: true, threshold_db: -40.0, range_db: 20.0, ..Default::default() });
        let mut l = vec![0.001f32; 3 * 48_000];
        let mut r = l.clone();
        g.process(&mut l, &mut r);
        assert!((g.gain_db() + 20.0).abs() < 0.5, "gate gain {}", g.gain_db());
        let mut l = vec![0.5f32; 4800];
        let mut r = l.clone();
        g.process(&mut l, &mut r);
        assert!(g.gain_db() > -0.5);
    }
}
