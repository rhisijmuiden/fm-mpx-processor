//! Stereo: delay-based widening of mono-ish material, an L−R reverb and FM hiss
//! reduction. All three only change the side (L−R) signal, so the mono sum that a
//! mono radio plays is untouched.

use crate::config::{FmHissConfig, LrReverbConfig, StereoDelayConfig};
use crate::dsp::biquad::{Biquad, Coefs, Lr4, BUTTERWORTH_Q};
use crate::dsp::dynamics::{coef_ms, db_to_lin, lin_to_db};

// ------------------------------------------------------------------ stereo delay

/// Widening by adding a delayed, band-limited copy of the mid signal to the side
/// signal (the classic Lauridsen/Haas technique). The amount backs off automatically
/// when the material is already wide.
pub struct StereoDelay {
    fs: f32,
    buf: Vec<f32>,
    w: usize,
    delay: usize,
    hp: Biquad,
    lp: Biquad,
    amount: f32,
    max_width: f32,
    pm: f32,
    ps: f32,
    sm: f32,
    pub width: f32,
}

impl StereoDelay {
    pub fn new(fs: f32, cfg: &StereoDelayConfig) -> Self {
        let mut s = Self {
            fs,
            buf: vec![0.0; (0.032 * fs) as usize],
            w: 0,
            delay: 1,
            hp: Biquad::default(),
            lp: Biquad::default(),
            amount: 0.0,
            max_width: 1.0,
            pm: 0.0,
            ps: 0.0,
            sm: coef_ms(300.0, fs),
            width: 0.0,
        };
        s.set_config(cfg);
        s
    }

    pub fn set_config(&mut self, cfg: &StereoDelayConfig) {
        self.delay = ((cfg.delay_ms * 0.001 * self.fs) as usize).clamp(1, self.buf.len() - 1);
        self.hp.c = Coefs::highpass(self.fs, cfg.low_hz, BUTTERWORTH_Q);
        self.lp.c = Coefs::lowpass(self.fs, cfg.high_hz, BUTTERWORTH_Q);
        self.amount = cfg.amount;
        self.max_width = cfg.max_width;
    }

    pub fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        let n = self.buf.len();
        for i in 0..l.len() {
            let m = 0.5 * (l[i] + r[i]);
            let s = 0.5 * (l[i] - r[i]);
            self.pm += (m * m - self.pm) * self.sm;
            self.ps += (s * s - self.ps) * self.sm;
            self.width = (self.ps / (self.pm + 1e-9)).sqrt().min(2.0);
            self.buf[self.w] = m;
            let d = self.buf[(self.w + n - self.delay) % n];
            self.w = (self.w + 1) % n;
            let d = self.lp.process(self.hp.process(d));
            let k = self.amount * ((self.max_width - self.width) / self.max_width).clamp(0.0, 1.0);
            let s2 = s + k * d;
            l[i] = m + s2;
            r[i] = m - s2;
        }
    }
}

// ------------------------------------------------------------------ L−R reverb

struct Comb {
    buf: Vec<f32>,
    i: usize,
    store: f32,
}

impl Comb {
    #[inline]
    fn process(&mut self, x: f32, fb: f32, damp: f32) -> f32 {
        let y = self.buf[self.i];
        self.store = y * (1.0 - damp) + self.store * damp;
        self.buf[self.i] = x + self.store * fb;
        self.i = (self.i + 1) % self.buf.len();
        y
    }
}

struct Allpass {
    buf: Vec<f32>,
    i: usize,
}

impl Allpass {
    #[inline]
    fn process(&mut self, x: f32) -> f32 {
        let b = self.buf[self.i];
        let y = b - x;
        self.buf[self.i] = x + b * 0.5;
        self.i = (self.i + 1) % self.buf.len();
        y
    }
}

/// Schroeder/Moorer room reverb (parallel damped combs into series allpasses), fed
/// by the mid signal and added to the side signal only.
pub struct LrReverb {
    fs: f32,
    pre: Vec<f32>,
    pre_w: usize,
    pre_d: usize,
    combs: Vec<Comb>,
    aps: Vec<Allpass>,
    hp: Biquad,
    wet: f32,
    fb: f32,
    damp: f32,
}

impl LrReverb {
    pub fn new(fs: f32, cfg: &LrReverbConfig) -> Self {
        let scale = fs / 44_100.0;
        let combs = [1116, 1188, 1277, 1356, 1422, 1491]
            .iter()
            .map(|&n| Comb { buf: vec![0.0; (n as f32 * scale) as usize], i: 0, store: 0.0 })
            .collect();
        let aps = [556, 441, 341].iter().map(|&n| Allpass { buf: vec![0.0; (n as f32 * scale) as usize], i: 0 }).collect();
        let mut r = Self {
            fs,
            pre: vec![0.0; (0.101 * fs) as usize],
            pre_w: 0,
            pre_d: 0,
            combs,
            aps,
            hp: Biquad::new(Coefs::highpass(fs, 200.0, BUTTERWORTH_Q)),
            wet: 0.0,
            fb: 0.8,
            damp: 0.3,
        };
        r.set_config(cfg);
        r
    }

    pub fn set_config(&mut self, cfg: &LrReverbConfig) {
        self.pre_d = ((cfg.predelay_ms * 0.001 * self.fs) as usize).min(self.pre.len() - 1);
        self.wet = cfg.wet * 0.25;
        self.fb = 0.70 + 0.28 * cfg.room_size;
        self.damp = cfg.damping * 0.6;
    }

    pub fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        let n = self.pre.len();
        for i in 0..l.len() {
            let m = 0.5 * (l[i] + r[i]);
            let s = 0.5 * (l[i] - r[i]);
            self.pre[self.pre_w] = m;
            let x = self.pre[(self.pre_w + n - self.pre_d) % n] * 0.1;
            self.pre_w = (self.pre_w + 1) % n;
            let mut y = 0.0;
            for c in self.combs.iter_mut() {
                y += c.process(x, self.fb, self.damp);
            }
            for a in self.aps.iter_mut() {
                y = a.process(y);
            }
            let y = self.hp.process(y) * self.wet;
            l[i] = m + s + y;
            r[i] = m - s - y;
        }
    }
}

// ------------------------------------------------------------------ FM hiss

/// Lowers the highs of the L−R signal. L−R sits on the 38 kHz subcarrier, where FM
/// noise is much higher than in the mono band; on weak reception the L−R highs are
/// what makes stereo hiss. In dynamic mode the reduction only applies while those
/// highs are quiet (when they are loud they mask the hiss and keep the image).
pub struct FmHiss {
    split: Lr4,
    env: f32,
    env_c: f32,
    gain: f32,
    gain_c: f32,
    full: f32,
    dynamic: bool,
    freq: f32,
    pub reduction_db: f32,
}

impl FmHiss {
    pub fn new(fs: f32, cfg: &FmHissConfig) -> Self {
        let mut h = Self {
            split: Lr4::lowpass(fs, 6000.0),
            env: 0.0,
            env_c: coef_ms(50.0, fs),
            gain: 1.0,
            gain_c: coef_ms(80.0, fs),
            full: 1.0,
            dynamic: true,
            freq: 0.0,
            reduction_db: 0.0,
        };
        h.set_config(fs, cfg);
        h
    }

    pub fn set_config(&mut self, fs: f32, cfg: &FmHissConfig) {
        if cfg.freq_hz != self.freq {
            self.freq = cfg.freq_hz;
            self.split = Lr4::lowpass(fs, cfg.freq_hz);
        }
        self.full = db_to_lin(-cfg.reduction_db);
        self.dynamic = cfg.dynamic;
    }

    pub fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        for i in 0..l.len() {
            let m = 0.5 * (l[i] + r[i]);
            let s = 0.5 * (l[i] - r[i]);
            let low = self.split.process(s);
            let high = s - low;
            let target = if self.dynamic {
                let a = high.abs();
                self.env = if a > self.env { a } else { self.env + (a - self.env) * self.env_c };
                // Full reduction below −40 dBFS, none above −25 dBFS.
                let t = ((lin_to_db(self.env) + 40.0) / 15.0).clamp(0.0, 1.0);
                self.full + (1.0 - self.full) * t
            } else {
                self.full
            };
            self.gain += (target - self.gain) * self.gain_c;
            let s2 = low + high * self.gain;
            l[i] = m + s2;
            r[i] = m - s2;
        }
        self.reduction_db = -lin_to_db(self.gain);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sine(f: f32, a: f32, n: usize) -> Vec<f32> {
        (0..n).map(|i| a * (2.0 * std::f32::consts::PI * f * i as f32 / 48_000.0).sin()).collect()
    }

    #[test]
    fn widening_keeps_the_mono_sum() {
        let mut w = StereoDelay::new(48_000.0, &StereoDelayConfig { enabled: true, amount: 1.0, ..Default::default() });
        let mut l = sine(1000.0, 0.5, 48_000);
        let mut r = l.clone();
        let src = l.clone();
        w.process(&mut l, &mut r);
        let side: f32 = l.iter().zip(&r).skip(24_000).map(|(a, b)| (a - b).abs()).fold(0.0, f32::max);
        assert!(side > 0.1, "no width added");
        for i in 0..48_000 {
            assert!((0.5 * (l[i] + r[i]) - src[i]).abs() < 1e-5);
        }
    }

    #[test]
    fn reverb_is_side_only() {
        let mut v = LrReverb::new(48_000.0, &LrReverbConfig { enabled: true, wet: 1.0, ..Default::default() });
        let mut l = sine(500.0, 0.5, 48_000);
        let mut r = l.clone();
        let src = l.clone();
        v.process(&mut l, &mut r);
        for i in 0..48_000 {
            assert!((0.5 * (l[i] + r[i]) - src[i]).abs() < 1e-5);
        }
        let side: f32 = l.iter().zip(&r).map(|(a, b)| (a - b).abs()).fold(0.0, f32::max);
        assert!(side > 0.001 && side < 1.0, "side {side}");
    }

    #[test]
    fn fm_hiss_reduces_quiet_side_highs() {
        let mut h = FmHiss::new(48_000.0, &FmHissConfig { enabled: true, freq_hz: 6000.0, reduction_db: 12.0, dynamic: true });
        let s = sine(10_000.0, 0.003, 48_000);
        let mut l = s.clone();
        let mut r: Vec<f32> = s.iter().map(|v| -v).collect();
        h.process(&mut l, &mut r);
        assert!(h.reduction_db > 10.0, "{}", h.reduction_db);
        let s = sine(10_000.0, 0.3, 48_000);
        let mut l = s.clone();
        let mut r: Vec<f32> = s.iter().map(|v| -v).collect();
        h.process(&mut l, &mut r);
        assert!(h.reduction_db < 1.0, "{}", h.reduction_db);
    }
}
