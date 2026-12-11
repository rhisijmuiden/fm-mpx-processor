//! Spectral repair in one short-time Fourier transform: noise reduction (PNR) and the
//! delossifier. Both work on the same 512-point frames (10.7 ms at 48 kHz, 50 %
//! overlap, square-root Hann windows), so turning on both costs one transform.
//!
//! * PNR: a per-bin noise floor is learned with a minimum-statistics tracker (it
//!   follows dips immediately and rises slowly). Bins close to the floor are
//!   attenuated with a Wiener-style gain that is smoothed over time and frequency
//!   to avoid "musical noise".
//! * Delossifier: lossy codecs leave holes in the high spectrum that open and close
//!   from frame to frame ("swirl"). Holes far below the local spectral envelope are
//!   filled with noise shaped to that envelope, and fast frame-to-frame jumps of the
//!   high bins are smoothed.
//!
//! Gains are computed from the mid (L+R) power so the stereo image does not move.

use std::sync::Arc;

use rustfft::num_complex::Complex32;
use rustfft::{Fft, FftPlanner};

use crate::config::{DelossifierConfig, PnrConfig};
use crate::dsp::dynamics::db_to_lin;

const N: usize = 512;
const HOP: usize = N / 2;
const BINS: usize = N / 2 + 1;

pub struct Spectral {
    fs: f32,
    fwd: Arc<dyn Fft<f32>>,
    inv: Arc<dyn Fft<f32>>,
    win: Vec<f32>,
    inbuf: [Vec<f32>; 2],
    outacc: [Vec<f32>; 2],
    outbuf: [Vec<f32>; 2],
    pos: usize,
    spec: [Vec<Complex32>; 2],
    scratch: Vec<Complex32>,
    // PNR state
    pub pnr_on: bool,
    smooth: Vec<f32>,
    noise: Vec<f32>,
    gain: Vec<f32>,
    rise: f32,
    beta: f32,
    floor: f32,
    // Delossifier state
    pub deloss_on: bool,
    prev_mag: Vec<f32>,
    env: Vec<f32>,
    min_bin: usize,
    fill: f32,
    smoothing: f32,
    rng: u32,
    /// Mean PNR attenuation of the last frame, dB (≥ 0).
    pub reduction_db: f32,
}

impl Spectral {
    pub fn new(fs: f32, pnr: &PnrConfig, del: &DelossifierConfig) -> Self {
        let mut planner = FftPlanner::new();
        let fwd = planner.plan_fft_forward(N);
        let inv = planner.plan_fft_inverse(N);
        let scratch_len = fwd.get_inplace_scratch_len().max(inv.get_inplace_scratch_len());
        // Periodic Hann, square-rooted: analysis × synthesis sums to 1 at 50 % overlap.
        let win = (0..N).map(|i| (0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / N as f32).cos()).sqrt()).collect();
        let mut s = Self {
            fs,
            fwd,
            inv,
            win,
            inbuf: [vec![0.0; N], vec![0.0; N]],
            outacc: [vec![0.0; N], vec![0.0; N]],
            outbuf: [vec![0.0; HOP], vec![0.0; HOP]],
            pos: 0,
            spec: [vec![Complex32::default(); N], vec![Complex32::default(); N]],
            scratch: vec![Complex32::default(); scratch_len],
            pnr_on: false,
            smooth: vec![0.0; BINS],
            noise: vec![1.0; BINS],
            gain: vec![1.0; BINS],
            rise: 1.0,
            beta: 1.0,
            floor: 0.25,
            deloss_on: false,
            prev_mag: vec![0.0; BINS],
            env: vec![0.0; BINS],
            min_bin: 0,
            fill: 0.0,
            smoothing: 0.0,
            rng: 0x1234_5678,
            reduction_db: 0.0,
        };
        s.set_config(pnr, del);
        s
    }

    pub fn set_config(&mut self, pnr: &PnrConfig, del: &DelossifierConfig) {
        self.pnr_on = pnr.enabled;
        let frames_per_s = self.fs / HOP as f32;
        // Power may rise 10 dB in learn_s seconds.
        self.rise = 10f32.powf(1.0 / (pnr.learn_s * frames_per_s));
        self.beta = 10f32.powf(pnr.sensitivity_db / 10.0);
        self.floor = db_to_lin(-pnr.reduction_db);
        self.deloss_on = del.enabled;
        self.min_bin = ((del.min_freq_hz / self.fs * N as f32) as usize).clamp(1, BINS - 1);
        self.fill = del.strength;
        self.smoothing = del.smoothing;
    }

    pub fn latency(&self) -> usize {
        N
    }

    fn noise_rand(&mut self) -> f32 {
        self.rng = self.rng.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (self.rng >> 8) as f32 / (1u32 << 24) as f32 * std::f32::consts::TAU
    }

    fn frame(&mut self) {
        for c in 0..2 {
            for i in 0..N {
                self.spec[c][i] = Complex32::new(self.inbuf[c][i] * self.win[i], 0.0);
            }
            self.fwd.process_with_scratch(&mut self.spec[c], &mut self.scratch);
        }
        // Mid power per bin.
        let mut gains = [1.0f32; BINS];
        let mut red_sum = 0.0f32;
        if self.pnr_on {
            for k in 0..BINS {
                let p = 0.25 * (self.spec[0][k] + self.spec[1][k]).norm_sqr() + 1e-12;
                self.smooth[k] += (p - self.smooth[k]) * 0.3;
                let s = self.smooth[k];
                self.noise[k] = if s < self.noise[k] { s } else { self.noise[k] * self.rise };
                let g = (1.0 - self.beta * self.noise[k] / s).max(0.0).sqrt().max(self.floor);
                // Fast to open, slower to close (≈ 50 ms).
                self.gain[k] = if g > self.gain[k] { g } else { self.gain[k] + (g - self.gain[k]) * 0.35 };
            }
            for k in 0..BINS {
                let a = self.gain[k.saturating_sub(1)];
                let b = self.gain[(k + 1).min(BINS - 1)];
                gains[k] = 0.25 * a + 0.5 * self.gain[k] + 0.25 * b;
                red_sum += -20.0 * gains[k].max(1e-6).log10();
            }
        }
        self.reduction_db = red_sum / BINS as f32;

        if self.deloss_on {
            // Envelope: mid magnitude smoothed over ±6 bins (box) and over time.
            let mut mag = [0.0f32; BINS];
            for k in 0..BINS {
                mag[k] = 0.5 * (self.spec[0][k] + self.spec[1][k]).norm() * gains[k];
            }
            let w = 6usize;
            let mut prefix = [0.0f32; BINS + 1];
            for k in 0..BINS {
                prefix[k + 1] = prefix[k] + mag[k];
            }
            for k in 0..BINS {
                let lo = k.saturating_sub(w);
                let hi = (k + w).min(BINS - 1);
                let local = (prefix[hi + 1] - prefix[lo]) / (hi - lo + 1) as f32;
                self.env[k] += (local - self.env[k]) * 0.5;
            }
            for k in self.min_bin..BINS {
                let m = mag[k];
                let env = self.env[k];
                let prev = self.prev_mag[k];
                let mut g = gains[k];
                // Smooth fast jumps: move the magnitude towards the previous frame.
                if self.smoothing > 0.0 && m > 1e-9 && prev > 0.0 {
                    let target = m + (prev - m) * self.smoothing * 0.7;
                    g *= (target / m).clamp(0.5, 2.0);
                }
                let out_mag = m * g / gains[k].max(1e-6);
                self.prev_mag[k] = out_mag;
                if self.fill > 0.0 && out_mag < env * 0.18 && env > 1e-7 {
                    // Spectral hole: fill with noise at the envelope level − 9 dB.
                    let add = env * 0.35 * self.fill;
                    let ph = self.noise_rand();
                    let (s, c) = ph.sin_cos();
                    let n = Complex32::new(c * add, s * add);
                    for ch in 0..2 {
                        self.spec[ch][k] = self.spec[ch][k] * g + n;
                    }
                    gains[k] = 1.0;
                    continue;
                }
                gains[k] = g;
            }
            for k in 0..self.min_bin {
                self.prev_mag[k] = mag[k];
            }
        }
        for c in 0..2 {
            for k in 0..BINS {
                let g = gains[k];
                self.spec[c][k] *= g;
                if k > 0 && k < N / 2 {
                    self.spec[c][N - k] = self.spec[c][k].conj();
                }
            }
            self.inv.process_with_scratch(&mut self.spec[c], &mut self.scratch);
            let norm = 1.0 / N as f32;
            for i in 0..N {
                self.outacc[c][i] += self.spec[c][i].re * norm * self.win[i];
            }
            self.outbuf[c].copy_from_slice(&self.outacc[c][..HOP]);
            self.outacc[c].copy_within(HOP.., 0);
            self.outacc[c][N - HOP..].fill(0.0);
            self.inbuf[c].copy_within(HOP.., 0);
        }
    }

    pub fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        for i in 0..l.len() {
            self.inbuf[0][N - HOP + self.pos] = l[i];
            self.inbuf[1][N - HOP + self.pos] = r[i];
            l[i] = self.outbuf[0][self.pos];
            r[i] = self.outbuf[1][self.pos];
            self.pos += 1;
            if self.pos == HOP {
                self.pos = 0;
                self.frame();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(s: &mut Spectral, x: &[f32]) -> Vec<f32> {
        let mut l = x.to_vec();
        let mut r = x.to_vec();
        for c in l.chunks_mut(240).zip(r.chunks_mut(240)) {
            s.process(c.0, c.1);
        }
        l
    }

    #[test]
    fn transparent_when_settings_neutral() {
        let pnr = PnrConfig { enabled: false, ..Default::default() };
        let del = DelossifierConfig { enabled: false, ..Default::default() };
        let mut s = Spectral::new(48_000.0, &pnr, &del);
        let x: Vec<f32> = (0..48_000).map(|i| 0.5 * (2.0 * std::f32::consts::PI * 440.0 * i as f32 / 48_000.0).sin()).collect();
        let y = run(&mut s, &x);
        let lat = s.latency();
        let err = (10_000..40_000).map(|i| (y[i + lat] - x[i]).abs()).fold(0.0f32, f32::max);
        assert!(err < 1e-3, "reconstruction error {err} (latency {lat})");
    }

    #[test]
    fn pnr_reduces_steady_noise_but_keeps_tone() {
        let pnr = PnrConfig { enabled: true, reduction_db: 20.0, sensitivity_db: 6.0, learn_s: 2.0 };
        let del = DelossifierConfig::default();
        let mut s = Spectral::new(48_000.0, &pnr, &del);
        let mut seed = 7u32;
        let noise: Vec<f32> = (0..48_000 * 4)
            .map(|_| {
                seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                ((seed >> 8) as f32 / (1u32 << 24) as f32 * 2.0 - 1.0) * 0.01
            })
            .collect();
        let y = run(&mut s, &noise);
        let p_in: f32 = noise[48_000 * 3..].iter().map(|v| v * v).sum();
        let p_out: f32 = y[48_000 * 3..].iter().map(|v| v * v).sum();
        assert!(p_out < p_in * 0.2, "noise only reduced to {}", p_out / p_in);
        // A loud tone on top passes.
        let x: Vec<f32> = noise.iter().enumerate().map(|(i, n)| n + 0.5 * (2.0 * std::f32::consts::PI * 1000.0 * i as f32 / 48_000.0).sin()).collect();
        let y = run(&mut s, &x);
        let p_in: f32 = x[48_000 * 3..].iter().map(|v| v * v).sum();
        let p_out: f32 = y[48_000 * 3..].iter().map(|v| v * v).sum();
        assert!(p_out > p_in * 0.8, "tone lost: {}", p_out / p_in);
    }
}
