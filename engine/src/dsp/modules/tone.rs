//! Tone and phase: equalizer, phase equalizer, phase rotator, True Bass, bass clipper
//! and output filter.

use crate::config::{BassClipperConfig, EqKind, EqualizerConfig, OutputFilterConfig, PhaseEqConfig, PhaseRotatorConfig, TrueBassConfig};
use crate::dsp::biquad::{Biquad, Coefs, Lr4, BUTTERWORTH_Q};
use crate::dsp::dynamics::db_to_lin;

/// A cascade of biquads applied to both channels with the same coefficients.
#[derive(Default)]
pub struct Cascade {
    secs: Vec<[Biquad; 2]>,
}

impl Cascade {
    /// Replace the coefficients. Filter state is kept when the number of sections stays the same.
    pub fn set(&mut self, coefs: &[Coefs]) {
        if coefs.len() != self.secs.len() {
            self.secs = coefs.iter().map(|c| [Biquad::new(*c); 2]).collect();
        } else {
            for (s, c) in self.secs.iter_mut().zip(coefs) {
                s[0].c = *c;
                s[1].c = *c;
            }
        }
    }

    pub fn is_empty(&self) -> bool {
        self.secs.is_empty()
    }

    pub fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        for s in self.secs.iter_mut() {
            for v in l.iter_mut() {
                *v = s[0].process(*v);
            }
            for v in r.iter_mut() {
                *v = s[1].process(*v);
            }
        }
    }
}

pub fn eq_coefs(fs: f32, cfg: &EqualizerConfig) -> Vec<Coefs> {
    cfg.bands
        .iter()
        .filter(|b| b.enabled)
        .filter(|b| matches!(b.kind, EqKind::LowPass | EqKind::HighPass) || b.gain_db.abs() > 0.01)
        .map(|b| match b.kind {
            EqKind::Peak => Coefs::peaking(fs, b.freq_hz, b.q, b.gain_db),
            EqKind::LowShelf => Coefs::low_shelf(fs, b.freq_hz, b.q.min(2.0), b.gain_db),
            EqKind::HighShelf => Coefs::high_shelf(fs, b.freq_hz, b.q.min(2.0), b.gain_db),
            EqKind::LowPass => Coefs::lowpass(fs, b.freq_hz, b.q),
            EqKind::HighPass => Coefs::highpass(fs, b.freq_hz, b.q),
        })
        .collect()
}

pub fn phase_eq_coefs(fs: f32, cfg: &PhaseEqConfig) -> Vec<Coefs> {
    cfg.sections.iter().filter(|s| s.enabled).map(|s| Coefs::allpass(fs, s.freq_hz, s.q)).collect()
}

/// Phase rotator: identical low-Q allpass sections around one frequency. This makes
/// asymmetric waveforms (typically male voices) more symmetric, so they need less
/// limiting for the same loudness.
pub fn rotator_coefs(fs: f32, cfg: &PhaseRotatorConfig) -> Vec<Coefs> {
    (0..cfg.stages).map(|_| Coefs::allpass(fs, cfg.freq_hz, 0.5)).collect()
}

pub fn output_filter_coefs(fs: f32, cfg: &OutputFilterConfig) -> Vec<Coefs> {
    let mut v = vec![];
    if cfg.highpass_hz >= 10.0 {
        if cfg.highpass_order >= 4 {
            // 4th-order Butterworth: Q = 0.541 and 1.307.
            v.push(Coefs::highpass(fs, cfg.highpass_hz, 0.541_196_1));
            v.push(Coefs::highpass(fs, cfg.highpass_hz, 1.306_563));
        } else {
            v.push(Coefs::highpass(fs, cfg.highpass_hz, BUTTERWORTH_Q));
        }
    }
    if cfg.lowpass_hz < 14_990.0 {
        v.push(Coefs::lowpass(fs, cfg.lowpass_hz, 0.541_196_1));
        v.push(Coefs::lowpass(fs, cfg.lowpass_hz, 1.306_563));
    }
    v
}

// ------------------------------------------------------------------ True Bass

/// Psychoacoustic bass: harmonics of the deepest bass (2nd and 3rd from a rectifier
/// and a soft saturator) make the bass audible on small radios, while a low shelf can
/// take away some of the sub-bass that costs deviation but is hardly heard.
pub struct TrueBass {
    fs: f32,
    lp: Lr4,
    hp: [Biquad; 2],
    bp_lp: Biquad,
    shelf: [Biquad; 2],
    dc: Biquad,
    drive: f32,
    amount: f32,
    freq: f32,
}

impl TrueBass {
    pub fn new(fs: f32, cfg: &TrueBassConfig) -> Self {
        let mut t = Self {
            fs,
            lp: Lr4::lowpass(fs, 90.0),
            hp: [Biquad::default(); 2],
            bp_lp: Biquad::default(),
            shelf: [Biquad::default(); 2],
            dc: Biquad::default(),
            drive: 1.0,
            amount: 0.0,
            freq: 0.0,
        };
        t.set_config(cfg);
        t
    }

    pub fn set_config(&mut self, cfg: &TrueBassConfig) {
        let fs = self.fs;
        if cfg.freq_hz != self.freq {
            self.freq = cfg.freq_hz;
            self.lp = Lr4::lowpass(fs, cfg.freq_hz);
            let h = Coefs::highpass(fs, cfg.freq_hz * 1.5, BUTTERWORTH_Q);
            self.hp = [Biquad::new(h); 2];
            self.bp_lp = Biquad::new(Coefs::lowpass(fs, (cfg.freq_hz * 5.0).min(1000.0), BUTTERWORTH_Q));
            self.dc = Biquad::new(Coefs::highpass(fs, 20.0, BUTTERWORTH_Q));
        }
        let sc = Coefs::low_shelf(fs, cfg.freq_hz * 0.7, BUTTERWORTH_Q, -cfg.sub_cut_db);
        self.shelf[0].c = sc;
        self.shelf[1].c = sc;
        self.drive = db_to_lin(cfg.drive_db);
        self.amount = db_to_lin(cfg.amount_db);
    }

    pub fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        for i in 0..l.len() {
            let b = self.lp.process(0.5 * (l[i] + r[i]));
            let d = b * self.drive;
            // Rectifier → even harmonics; tanh → odd harmonics. Both scale with the bass level.
            let h = 0.5 * self.dc.process(d.abs()) + (d.tanh() - d * 0.5) * 0.5;
            let h = self.hp[0].process(h);
            let h = self.hp[1].process(h);
            let h = self.bp_lp.process(h) / self.drive;
            l[i] = self.shelf[0].process(l[i]) + h * self.amount;
            r[i] = self.shelf[1].process(r[i]) + h * self.amount;
        }
    }
}

// ------------------------------------------------------------------ bass clipper

/// Clips only the bass band, so a heavy kick drum can no longer push the rest of the
/// audio down in the final limiter. The audio is split with Linkwitz-Riley filters;
/// the bass band is soft-clipped and the clipping error is passed through a gentle
/// first-order low-pass, which keeps most of the distortion in the bass while hardly
/// shifting it in phase against the bass it corrects.
pub struct BassClipper {
    fs: f32,
    lp: [Lr4; 2],
    hp: [Lr4; 2],
    harm: [Biquad; 2],
    harm_on: bool,
    thr: f32,
    hits: u32,
    count: u32,
    freq: f32,
    harm_f: f32,
}

#[inline]
fn soft_clip(x: f32, t: f32) -> f32 {
    let k = 0.7 * t;
    let a = x.abs();
    if a <= k {
        x
    } else {
        let span = t - k;
        (k + span * ((a - k) / span).tanh()).copysign(x)
    }
}

impl BassClipper {
    pub fn new(fs: f32, cfg: &BassClipperConfig) -> Self {
        let mut b = Self {
            fs,
            lp: [Lr4::lowpass(fs, 120.0); 2],
            hp: [Lr4::highpass(fs, 120.0); 2],
            harm: [Biquad::default(); 2],
            harm_on: false,
            thr: 0.5,
            hits: 0,
            count: 0,
            freq: 0.0,
            harm_f: 0.0,
        };
        b.set_config(cfg);
        b
    }

    pub fn set_config(&mut self, cfg: &BassClipperConfig) {
        if cfg.freq_hz != self.freq {
            self.freq = cfg.freq_hz;
            self.lp = [Lr4::lowpass(self.fs, cfg.freq_hz); 2];
            self.hp = [Lr4::highpass(self.fs, cfg.freq_hz); 2];
        }
        if cfg.harmonics_hz != self.harm_f {
            self.harm_f = cfg.harmonics_hz;
            // First order: H(s) = 1 / (s·τ + 1).
            let tau = 1.0 / (2.0 * std::f64::consts::PI * cfg.harmonics_hz as f64);
            let c = Coefs::first_order_shelf(self.fs, 0.0, tau);
            self.harm = [Biquad::new(c); 2];
        }
        self.harm_on = cfg.harmonics_hz < 999.0;
        self.thr = db_to_lin(cfg.threshold_db);
    }

    pub fn take_activity(&mut self) -> f32 {
        let a = if self.count == 0 { 0.0 } else { self.hits as f32 / self.count as f32 };
        self.hits = 0;
        self.count = 0;
        a
    }

    pub fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        for (c, buf) in [l, r].into_iter().enumerate() {
            for v in buf.iter_mut() {
                let low = self.lp[c].process(*v);
                let high = self.hp[c].process(*v);
                let err = soft_clip(low, self.thr) - low;
                if err != 0.0 {
                    self.hits += 1;
                }
                self.count += 1;
                let e = if self.harm_on { self.harm[c].process(err) } else { err };
                *v = high + low + e;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn eq_peak_has_its_gain_at_its_frequency() {
        let c = Coefs::peaking(48_000.0, 1000.0, 1.0, 6.0);
        let g = 20.0 * c.magnitude(48_000.0, 1000.0).log10();
        assert!((g - 6.0).abs() < 0.05, "{g}");
        let ls = Coefs::low_shelf(48_000.0, 100.0, 0.707, -6.0);
        assert!((20.0 * ls.magnitude(48_000.0, 20.0).log10() + 6.0).abs() < 0.3);
        assert!((20.0 * ls.magnitude(48_000.0, 5000.0).log10()).abs() < 0.1);
        let hs = Coefs::high_shelf(48_000.0, 8000.0, 0.707, 4.0);
        assert!((20.0 * hs.magnitude(48_000.0, 18_000.0).log10() - 4.0).abs() < 0.5);
    }

    #[test]
    fn bass_clipper_limits_bass_and_passes_mids() {
        let mut b = BassClipper::new(48_000.0, &BassClipperConfig { enabled: true, freq_hz: 120.0, threshold_db: -12.0, harmonics_hz: 400.0 });
        let n = 48_000;
        let mut l: Vec<f32> = (0..n).map(|i| 0.9 * (2.0 * std::f32::consts::PI * 50.0 * i as f32 / 48_000.0).sin()).collect();
        let mut r = l.clone();
        b.process(&mut l, &mut r);
        let peak = l[24_000..].iter().fold(0.0f32, |a, v| a.max(v.abs()));
        assert!(peak < 0.6, "bass peak {peak}");
        assert!(b.take_activity() > 0.0);
        let mut l: Vec<f32> = (0..n).map(|i| 0.9 * (2.0 * std::f32::consts::PI * 2000.0 * i as f32 / 48_000.0).sin()).collect();
        let mut r = l.clone();
        b.process(&mut l, &mut r);
        let peak = l[24_000..].iter().fold(0.0f32, |a, v| a.max(v.abs()));
        assert!((peak - 0.9).abs() < 0.02, "mid peak {peak}");
    }

    #[test]
    fn true_bass_adds_harmonics() {
        let mut t = TrueBass::new(48_000.0, &TrueBassConfig { enabled: true, sub_cut_db: 0.0, amount_db: 0.0, ..Default::default() });
        let n = 48_000;
        let mut l: Vec<f32> = (0..n).map(|i| 0.5 * (2.0 * std::f32::consts::PI * 50.0 * i as f32 / 48_000.0).sin()).collect();
        let mut r = l.clone();
        let orig = l.clone();
        t.process(&mut l, &mut r);
        // Energy at 100 Hz (2nd harmonic) appears.
        let p = |x: &[f32], f: f32| {
            let (mut re, mut im) = (0.0f32, 0.0f32);
            for (i, v) in x.iter().enumerate().skip(24_000) {
                let w = 2.0 * std::f32::consts::PI * f * i as f32 / 48_000.0;
                re += v * w.cos();
                im += v * w.sin();
            }
            (re * re + im * im).sqrt()
        };
        assert!(p(&l, 100.0) > 10.0 * p(&orig, 100.0) + 1.0);
    }
}
