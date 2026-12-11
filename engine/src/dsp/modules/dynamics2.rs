//! Extra dynamics: wideband compressor (post-AGC and singleband), a second multiband
//! with 2–6 bands, and transient restoration ("natural dynamics").

use crate::config::{CompressorConfig, Mb3Config, NaturalDynamicsConfig, SinglebandConfig};
use crate::dsp::biquad::{lr4_allpass, Biquad, Lr4};
use crate::dsp::dynamics::{coef_ms, db_to_lin, lin_to_db, Band};

// ------------------------------------------------------------------ compressor

/// Stereo-linked feed-forward compressor with a soft knee; the detector follows the
/// peak level in dB with separate attack and release.
pub struct Compressor {
    fs: f32,
    thr: f32,
    ratio: f32,
    knee: f32,
    att: f32,
    rel: f32,
    pre: f32,
    post: f32,
    env_db: f32,
    gr_db: f32,
    max_gr: f32,
}

impl Compressor {
    pub fn new(fs: f32) -> Self {
        Self { fs, thr: 0.0, ratio: 1.0, knee: 0.0, att: 0.1, rel: 0.01, pre: 1.0, post: 1.0, env_db: -120.0, gr_db: 0.0, max_gr: 0.0 }
    }

    #[allow(clippy::too_many_arguments)]
    fn set(&mut self, thr: f32, ratio: f32, knee: f32, att_ms: f32, rel_ms: f32, pre_db: f32, post_db: f32) {
        self.thr = thr;
        self.ratio = ratio;
        self.knee = knee;
        self.att = coef_ms(att_ms, self.fs);
        self.rel = coef_ms(rel_ms, self.fs);
        self.pre = db_to_lin(pre_db);
        self.post = db_to_lin(post_db);
    }

    pub fn set_post_agc(&mut self, c: &CompressorConfig) {
        self.set(c.threshold_db, c.ratio, c.knee_db, c.attack_ms, c.release_ms, 0.0, c.makeup_db);
    }

    pub fn set_singleband(&mut self, c: &SinglebandConfig) {
        self.set(c.threshold_db, c.ratio, c.knee_db, c.attack_ms, c.release_ms, c.drive_db, c.output_db);
    }

    /// Largest gain reduction since the last call, dB.
    pub fn take_gr(&mut self) -> f32 {
        std::mem::take(&mut self.max_gr)
    }

    pub fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        let slope = 1.0 - 1.0 / self.ratio;
        let half = self.knee * 0.5;
        for i in 0..l.len() {
            let a = l[i] * self.pre;
            let b = r[i] * self.pre;
            let x = lin_to_db(a.abs().max(b.abs()));
            let k = if x > self.env_db { self.att } else { self.rel };
            self.env_db += (x - self.env_db) * k;
            let over = self.env_db - self.thr;
            let gr = if over <= -half {
                0.0
            } else if over >= half || self.knee <= 0.0 {
                over * slope
            } else {
                (over + half) * (over + half) / (2.0 * self.knee) * slope
            };
            self.gr_db = gr;
            self.max_gr = self.max_gr.max(gr);
            let g = db_to_lin(-gr) * self.post;
            l[i] = a * g;
            r[i] = b * g;
        }
    }
}

// ------------------------------------------------------------------ multiband 3

/// Second multiband compressor with a variable number of bands (2–6), Linkwitz-Riley
/// crossovers and allpass compensation like the main multiband.
pub struct MultibandN {
    fs: f32,
    n: usize,
    xo: Vec<f32>,
    lp: Vec<[Lr4; 2]>,
    hp: Vec<[Lr4; 2]>,
    comp: Vec<Vec<[Biquad; 2]>>,
    bands: Vec<Band>,
    band_buf: Vec<[f32; 2]>,
}

impl MultibandN {
    pub fn new(fs: f32, cfg: &Mb3Config) -> Self {
        let mut m = Self { fs, n: 0, xo: vec![], lp: vec![], hp: vec![], comp: vec![], bands: vec![], band_buf: vec![[0.0; 2]; 6] };
        m.set_config(cfg);
        m
    }

    pub fn set_config(&mut self, cfg: &Mb3Config) {
        let n = cfg.bands_used.clamp(2, 6) as usize;
        let xo: Vec<f32> = cfg.crossovers_hz[..n - 1].to_vec();
        if n != self.n || xo != self.xo {
            let fs = self.fs;
            self.n = n;
            self.lp = xo.iter().map(|&f| [Lr4::lowpass(fs, f); 2]).collect();
            self.hp = xo.iter().map(|&f| [Lr4::highpass(fs, f); 2]).collect();
            self.comp = (0..n).map(|b| ((b + 1)..(n - 1)).map(|k| [lr4_allpass(fs, xo[k]); 2]).collect()).collect();
            self.xo = xo;
        }
        if self.bands.len() != n {
            self.bands = cfg.bands[..n].iter().map(|b| Band::new(self.fs, b)).collect();
        } else {
            for (b, c) in self.bands.iter_mut().zip(cfg.bands.iter()) {
                b.set(self.fs, c);
            }
        }
    }

    pub fn gain_reduction_db(&self) -> [f32; 6] {
        let mut out = [0.0; 6];
        for (o, b) in out.iter_mut().zip(self.bands.iter()) {
            *o = b.gr_db;
        }
        out
    }

    pub fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        let n = self.n;
        for i in 0..l.len() {
            let mut rest = [l[i], r[i]];
            for k in 0..n - 1 {
                for c in 0..2 {
                    self.band_buf[k][c] = self.lp[k][c].process(rest[c]);
                    rest[c] = self.hp[k][c].process(rest[c]);
                }
            }
            self.band_buf[n - 1] = rest;
            let (mut ol, mut or) = (0.0, 0.0);
            for b in 0..n {
                let mut v = self.band_buf[b];
                for ap in self.comp[b].iter_mut() {
                    v[0] = ap[0].process(v[0]);
                    v[1] = ap[1].process(v[1]);
                }
                let g = self.bands[b].gain(v[0], v[1]);
                ol += v[0] * g;
                or += v[1] * g;
            }
            l[i] = ol;
            r[i] = or;
        }
    }
}

// ------------------------------------------------------------------ natural dynamics

struct NdBand {
    fast: f32,
    slow: f32,
    gain_db: f32,
}

/// Transient restoration for material that was already squashed upstream: in three
/// bands, the level of a fast envelope is compared with a slow one; where the fast
/// one rises above the slow one (an attack), that band is briefly turned up.
pub struct NaturalDynamics {
    fs: f32,
    xo: [f32; 2],
    lp: [[Lr4; 2]; 2],
    hp: [[Lr4; 2]; 2],
    ap_low: [Biquad; 2],
    st: [NdBand; 3],
    amount: [f32; 3],
    max_db: f32,
    fast_att: f32,
    fast_rel: f32,
    slow: f32,
    gain_smooth: f32,
    peak_boost: f32,
}

impl NaturalDynamics {
    pub fn new(fs: f32, cfg: &NaturalDynamicsConfig) -> Self {
        let mut n = Self {
            fs,
            xo: [0.0; 2],
            lp: [[Lr4::lowpass(fs, 250.0); 2]; 2],
            hp: [[Lr4::highpass(fs, 250.0); 2]; 2],
            ap_low: [Biquad::default(); 2],
            st: std::array::from_fn(|_| NdBand { fast: -120.0, slow: -120.0, gain_db: 0.0 }),
            amount: [0.0; 3],
            max_db: 0.0,
            fast_att: coef_ms(1.0, fs),
            fast_rel: coef_ms(30.0, fs),
            slow: 0.0,
            gain_smooth: coef_ms(3.0, fs),
            peak_boost: 0.0,
        };
        n.set_config(cfg);
        n
    }

    pub fn set_config(&mut self, cfg: &NaturalDynamicsConfig) {
        if cfg.crossovers_hz != self.xo {
            let fs = self.fs;
            self.xo = cfg.crossovers_hz;
            for k in 0..2 {
                self.lp[k] = [Lr4::lowpass(fs, self.xo[k]); 2];
                self.hp[k] = [Lr4::highpass(fs, self.xo[k]); 2];
            }
            self.ap_low = [lr4_allpass(fs, self.xo[1]); 2];
        }
        self.amount = cfg.amount;
        self.max_db = cfg.max_db;
        self.slow = coef_ms(cfg.speed_ms, self.fs);
    }

    /// Largest boost since the last call, dB.
    pub fn take_boost(&mut self) -> f32 {
        std::mem::take(&mut self.peak_boost)
    }

    pub fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        for i in 0..l.len() {
            let x = [l[i], r[i]];
            let mut b = [[0.0f32; 2]; 3];
            for c in 0..2 {
                let low = self.lp[0][c].process(x[c]);
                let rest = self.hp[0][c].process(x[c]);
                b[0][c] = self.ap_low[c].process(low);
                b[1][c] = self.lp[1][c].process(rest);
                b[2][c] = self.hp[1][c].process(rest);
            }
            let (mut ol, mut or) = (0.0, 0.0);
            for k in 0..3 {
                let s = &mut self.st[k];
                let lvl = lin_to_db(b[k][0].abs().max(b[k][1].abs()));
                let fk = if lvl > s.fast { self.fast_att } else { self.fast_rel };
                s.fast += (lvl - s.fast) * fk;
                s.slow += (s.fast - s.slow) * self.slow;
                let want = ((s.fast - s.slow) * self.amount[k]).clamp(0.0, self.max_db);
                s.gain_db += (want - s.gain_db) * self.gain_smooth;
                self.peak_boost = self.peak_boost.max(s.gain_db);
                let g = db_to_lin(s.gain_db);
                ol += b[k][0] * g;
                or += b[k][1] * g;
            }
            l[i] = ol;
            r[i] = or;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::BandConfig;

    fn tone(f: f32, a: f32, n: usize) -> Vec<f32> {
        (0..n).map(|i| a * (2.0 * std::f32::consts::PI * f * i as f32 / 48_000.0).sin()).collect()
    }

    #[test]
    fn mb3_is_flat_with_bands_neutral() {
        let mut cfg = Mb3Config { enabled: true, bands_used: 5, ..Default::default() };
        for b in cfg.bands.iter_mut() {
            *b = BandConfig { enabled: false, makeup_db: 0.0, ..Default::default() };
        }
        let mut m = MultibandN::new(48_000.0, &cfg);
        for &f in &[60.0, 500.0, 2000.0, 9000.0] {
            let mut l = tone(f, 0.5, 48_000);
            let mut r = l.clone();
            m.process(&mut l, &mut r);
            let peak = l[24_000..].iter().fold(0.0f32, |a, v| a.max(v.abs()));
            assert!((lin_to_db(peak / 0.5)).abs() < 0.2, "{f} Hz: {} dB", lin_to_db(peak / 0.5));
        }
    }

    #[test]
    fn compressor_reduces_above_threshold() {
        let mut c = Compressor::new(48_000.0);
        c.set_post_agc(&CompressorConfig { enabled: true, threshold_db: -20.0, ratio: 4.0, knee_db: 0.0, attack_ms: 5.0, release_ms: 100.0, makeup_db: 0.0 });
        let mut l = tone(1000.0, 1.0, 48_000);
        let mut r = l.clone();
        c.process(&mut l, &mut r);
        // 20 dB over at 4:1 → 15 dB reduction (peak detector, so close to that).
        let gr = c.take_gr();
        assert!((gr - 15.0).abs() < 1.5, "gr {gr}");
    }

    #[test]
    fn natural_dynamics_boosts_attacks_only() {
        let cfg = NaturalDynamicsConfig { enabled: true, amount: [1.0; 3], max_db: 6.0, ..Default::default() };
        let mut n = NaturalDynamics::new(48_000.0, &cfg);
        let mut l = tone(1000.0, 0.3, 48_000);
        let mut r = l.clone();
        n.process(&mut l, &mut r);
        let _ = n.take_boost();
        // Steady tone: no boost.
        let mut l = tone(1000.0, 0.3, 4800);
        let mut r = l.clone();
        n.process(&mut l, &mut r);
        assert!(n.take_boost() < 0.5);
        // Sudden +12 dB step: boosted.
        let mut l = tone(1000.0, 1.2, 4800);
        let mut r = l.clone();
        n.process(&mut l, &mut r);
        assert!(n.take_boost() > 3.0);
    }
}
