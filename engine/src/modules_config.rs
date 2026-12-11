//! Settings of the extra processing modules (repair, tone, dynamics, bass, stereo, output).
//!
//! Every module is off by default, so an existing configuration or preset sounds the
//! same after an update and costs no extra CPU. `ModulesConfig::sanitize` keeps every
//! value inside a range the DSP can handle.

use serde::{Deserialize, Serialize};

use crate::config::BandConfig;

fn clampf(v: &mut f32, lo: f32, hi: f32) {
    if !v.is_finite() {
        *v = lo;
    }
    *v = v.clamp(lo, hi);
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(default)]
pub struct ModulesConfig {
    pub declipper: DeclipperConfig,
    pub pnr: PnrConfig,
    pub delossifier: DelossifierConfig,
    pub noise_gate: NoiseGateConfig,
    pub phase_eq: PhaseEqConfig,
    pub phase_rotator: PhaseRotatorConfig,
    pub natural_dynamics: NaturalDynamicsConfig,
    pub post_agc: CompressorConfig,
    pub equalizer: EqualizerConfig,
    pub true_bass: TrueBassConfig,
    pub mb3: Mb3Config,
    pub singleband: SinglebandConfig,
    pub stereo_delay: StereoDelayConfig,
    pub lr_reverb: LrReverbConfig,
    pub fm_hiss: FmHissConfig,
    pub bass_clipper: BassClipperConfig,
    pub output_filter: OutputFilterConfig,
}

// ------------------------------------------------------------------ repair

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct DeclipperConfig {
    pub enabled: bool,
    /// A sample counts as clipped above this fraction of the recent peak level (0.80–0.999).
    pub threshold: f32,
    /// How far a rebuilt peak may rise above the clipped level, dB.
    pub max_restore_db: f32,
}

impl Default for DeclipperConfig {
    fn default() -> Self {
        Self { enabled: false, threshold: 0.97, max_restore_db: 6.0 }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct PnrConfig {
    pub enabled: bool,
    /// Largest attenuation of noise, dB.
    pub reduction_db: f32,
    /// How far above the learned noise floor a signal must be to pass untouched, dB.
    pub sensitivity_db: f32,
    /// How fast the noise floor may rise, seconds per 10 dB.
    pub learn_s: f32,
}

impl Default for PnrConfig {
    fn default() -> Self {
        Self { enabled: false, reduction_db: 12.0, sensitivity_db: 6.0, learn_s: 8.0 }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct DelossifierConfig {
    pub enabled: bool,
    /// How much the spectral holes of lossy codecs are filled (0–1).
    pub strength: f32,
    /// Lowest frequency that is treated, Hz.
    pub min_freq_hz: f32,
    /// Smoothing of high-frequency "swirl" over time (0–1).
    pub smoothing: f32,
}

impl Default for DelossifierConfig {
    fn default() -> Self {
        Self { enabled: false, strength: 0.6, min_freq_hz: 2000.0, smoothing: 0.4 }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct NoiseGateConfig {
    pub enabled: bool,
    /// Gate opens above this peak level, dBFS.
    pub threshold_db: f32,
    /// Attenuation when closed, dB.
    pub range_db: f32,
    pub attack_ms: f32,
    pub hold_ms: f32,
    pub release_ms: f32,
}

impl Default for NoiseGateConfig {
    fn default() -> Self {
        Self { enabled: false, threshold_db: -55.0, range_db: 12.0, attack_ms: 2.0, hold_ms: 150.0, release_ms: 300.0 }
    }
}

// ------------------------------------------------------------------ phase

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct PhaseSection {
    pub enabled: bool,
    pub freq_hz: f32,
    pub q: f32,
}

impl Default for PhaseSection {
    fn default() -> Self {
        Self { enabled: false, freq_hz: 100.0, q: 0.7 }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct PhaseEqConfig {
    pub enabled: bool,
    /// Second-order allpass sections that shift phase around their frequency.
    pub sections: [PhaseSection; 4],
}

impl Default for PhaseEqConfig {
    fn default() -> Self {
        let f = [60.0, 120.0, 250.0, 500.0];
        Self { enabled: false, sections: std::array::from_fn(|i| PhaseSection { enabled: i == 0, freq_hz: f[i], q: 0.7 }) }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct PhaseRotatorConfig {
    pub enabled: bool,
    pub freq_hz: f32,
    /// Number of allpass stages (1–8).
    pub stages: u8,
}

impl Default for PhaseRotatorConfig {
    fn default() -> Self {
        Self { enabled: false, freq_hz: 200.0, stages: 4 }
    }
}

// ------------------------------------------------------------------ dynamics

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct NaturalDynamicsConfig {
    pub enabled: bool,
    /// Two crossovers giving three bands.
    pub crossovers_hz: [f32; 2],
    /// Transient restoration per band (0 = off, 1 = full).
    pub amount: [f32; 3],
    /// Largest boost of a transient, dB.
    pub max_db: f32,
    /// Time window that defines "the average" a transient stands out from, ms.
    pub speed_ms: f32,
}

impl Default for NaturalDynamicsConfig {
    fn default() -> Self {
        Self { enabled: false, crossovers_hz: [250.0, 4000.0], amount: [0.5, 0.5, 0.4], max_db: 6.0, speed_ms: 120.0 }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct CompressorConfig {
    pub enabled: bool,
    pub threshold_db: f32,
    pub ratio: f32,
    pub knee_db: f32,
    pub attack_ms: f32,
    pub release_ms: f32,
    pub makeup_db: f32,
}

impl Default for CompressorConfig {
    fn default() -> Self {
        Self { enabled: false, threshold_db: -20.0, ratio: 2.0, knee_db: 6.0, attack_ms: 50.0, release_ms: 500.0, makeup_db: 0.0 }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct SinglebandConfig {
    pub enabled: bool,
    /// Gain into the compressor, dB.
    pub drive_db: f32,
    pub threshold_db: f32,
    pub ratio: f32,
    pub knee_db: f32,
    pub attack_ms: f32,
    pub release_ms: f32,
    /// Output level, dB.
    pub output_db: f32,
}

impl Default for SinglebandConfig {
    fn default() -> Self {
        Self { enabled: false, drive_db: 0.0, threshold_db: -14.0, ratio: 3.0, knee_db: 6.0, attack_ms: 10.0, release_ms: 200.0, output_db: 0.0 }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Mb3Config {
    pub enabled: bool,
    /// Number of bands in use (2–6).
    pub bands_used: u8,
    pub crossovers_hz: [f32; 5],
    pub bands: [BandConfig; 6],
}

impl Default for Mb3Config {
    fn default() -> Self {
        Self {
            enabled: false,
            bands_used: 4,
            crossovers_hz: [150.0, 800.0, 3000.0, 8000.0, 12000.0],
            bands: std::array::from_fn(|i| BandConfig {
                threshold_db: -18.0,
                ratio: 2.0,
                attack_ms: [40.0, 25.0, 12.0, 6.0, 4.0, 3.0][i],
                release_ms: [400.0, 300.0, 220.0, 160.0, 130.0, 120.0][i],
                makeup_db: 0.0,
                ..Default::default()
            }),
        }
    }
}

// ------------------------------------------------------------------ tone

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum EqKind {
    Peak,
    LowShelf,
    HighShelf,
    LowPass,
    HighPass,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct EqBand {
    pub enabled: bool,
    pub kind: EqKind,
    pub freq_hz: f32,
    pub gain_db: f32,
    pub q: f32,
}

impl Default for EqBand {
    fn default() -> Self {
        Self { enabled: true, kind: EqKind::Peak, freq_hz: 1000.0, gain_db: 0.0, q: 1.0 }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct EqualizerConfig {
    pub enabled: bool,
    pub bands: [EqBand; 8],
}

impl Default for EqualizerConfig {
    fn default() -> Self {
        let f = [40.0, 100.0, 250.0, 600.0, 1500.0, 3500.0, 8000.0, 12000.0];
        let mut bands: [EqBand; 8] = std::array::from_fn(|i| EqBand { freq_hz: f[i], ..Default::default() });
        bands[0].kind = EqKind::LowShelf;
        bands[0].q = 0.7;
        bands[7].kind = EqKind::HighShelf;
        bands[7].q = 0.7;
        Self { enabled: false, bands }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct TrueBassConfig {
    pub enabled: bool,
    /// Bass below this frequency feeds the harmonic generator, Hz.
    pub freq_hz: f32,
    /// Level of the added harmonics, dB.
    pub amount_db: f32,
    /// Reduction of the deepest bass (saves deviation), dB.
    pub sub_cut_db: f32,
    /// Drive of the harmonic generator, dB.
    pub drive_db: f32,
}

impl Default for TrueBassConfig {
    fn default() -> Self {
        Self { enabled: false, freq_hz: 90.0, amount_db: -6.0, sub_cut_db: 3.0, drive_db: 6.0 }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct BassClipperConfig {
    pub enabled: bool,
    /// Split frequency of the bass band, Hz.
    pub freq_hz: f32,
    /// Bass clip level, dBFS.
    pub threshold_db: f32,
    /// The clipping distortion is low-passed here, Hz.
    pub harmonics_hz: f32,
}

impl Default for BassClipperConfig {
    fn default() -> Self {
        Self { enabled: false, freq_hz: 120.0, threshold_db: -6.0, harmonics_hz: 200.0 }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct OutputFilterConfig {
    pub enabled: bool,
    /// High-pass frequency, Hz (0 = off).
    pub highpass_hz: f32,
    /// 2 or 4.
    pub highpass_order: u8,
    /// Low-pass frequency, Hz (15000 = off, the stereo encoder already cuts at 15 kHz).
    pub lowpass_hz: f32,
}

impl Default for OutputFilterConfig {
    fn default() -> Self {
        Self { enabled: false, highpass_hz: 30.0, highpass_order: 2, lowpass_hz: 15000.0 }
    }
}

// ------------------------------------------------------------------ stereo

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct StereoDelayConfig {
    pub enabled: bool,
    /// Delay of the mid signal that is added to L−R, ms.
    pub delay_ms: f32,
    /// Amount of added width (0–1).
    pub amount: f32,
    /// Above this width (side/mid) nothing is added (0–1).
    pub max_width: f32,
    /// Only this band is widened, Hz.
    pub low_hz: f32,
    pub high_hz: f32,
}

impl Default for StereoDelayConfig {
    fn default() -> Self {
        Self { enabled: false, delay_ms: 7.0, amount: 0.4, max_width: 0.6, low_hz: 200.0, high_hz: 10000.0 }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct LrReverbConfig {
    pub enabled: bool,
    /// Reverb level added to L−R (0–1).
    pub wet: f32,
    /// Room size, 0 (small) – 1 (hall).
    pub room_size: f32,
    /// High-frequency damping (0–1).
    pub damping: f32,
    pub predelay_ms: f32,
}

impl Default for LrReverbConfig {
    fn default() -> Self {
        Self { enabled: false, wet: 0.15, room_size: 0.5, damping: 0.5, predelay_ms: 10.0 }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct FmHissConfig {
    pub enabled: bool,
    /// L−R content above this frequency is reduced, Hz.
    pub freq_hz: f32,
    pub reduction_db: f32,
    /// Only reduce when the L−R highs are quiet (where hiss is audible).
    pub dynamic: bool,
}

impl Default for FmHissConfig {
    fn default() -> Self {
        Self { enabled: false, freq_hz: 6000.0, reduction_db: 6.0, dynamic: true }
    }
}

// ------------------------------------------------------------------ sanitize

fn band(b: &mut BandConfig) {
    clampf(&mut b.threshold_db, -60.0, 0.0);
    clampf(&mut b.ratio, 1.0, 20.0);
    clampf(&mut b.knee_db, 0.0, 24.0);
    clampf(&mut b.attack_ms, 0.1, 500.0);
    clampf(&mut b.release_ms, 5.0, 5000.0);
    clampf(&mut b.makeup_db, 0.0, 24.0);
    clampf(&mut b.gain_db, -24.0, 12.0);
}

impl ModulesConfig {
    pub fn sanitize(&mut self) {
        let d = &mut self.declipper;
        clampf(&mut d.threshold, 0.8, 0.999);
        clampf(&mut d.max_restore_db, 0.0, 12.0);

        let p = &mut self.pnr;
        clampf(&mut p.reduction_db, 0.0, 30.0);
        clampf(&mut p.sensitivity_db, 0.0, 15.0);
        clampf(&mut p.learn_s, 1.0, 60.0);

        let l = &mut self.delossifier;
        clampf(&mut l.strength, 0.0, 1.0);
        clampf(&mut l.min_freq_hz, 600.0, 12000.0);
        clampf(&mut l.smoothing, 0.0, 1.0);

        let g = &mut self.noise_gate;
        clampf(&mut g.threshold_db, -90.0, -20.0);
        clampf(&mut g.range_db, 0.0, 80.0);
        clampf(&mut g.attack_ms, 0.1, 100.0);
        clampf(&mut g.hold_ms, 0.0, 2000.0);
        clampf(&mut g.release_ms, 5.0, 5000.0);

        for s in self.phase_eq.sections.iter_mut() {
            clampf(&mut s.freq_hz, 20.0, 15000.0);
            clampf(&mut s.q, 0.3, 10.0);
        }
        clampf(&mut self.phase_rotator.freq_hz, 50.0, 1500.0);
        self.phase_rotator.stages = self.phase_rotator.stages.clamp(1, 8);

        let n = &mut self.natural_dynamics;
        clampf(&mut n.crossovers_hz[0], 60.0, 2000.0);
        let lo = n.crossovers_hz[0] * 1.5;
        clampf(&mut n.crossovers_hz[1], lo, 12000.0);
        for a in n.amount.iter_mut() {
            clampf(a, 0.0, 1.0);
        }
        clampf(&mut n.max_db, 0.0, 12.0);
        clampf(&mut n.speed_ms, 20.0, 1000.0);

        let c = &mut self.post_agc;
        clampf(&mut c.threshold_db, -50.0, 0.0);
        clampf(&mut c.ratio, 1.0, 20.0);
        clampf(&mut c.knee_db, 0.0, 24.0);
        clampf(&mut c.attack_ms, 0.1, 1000.0);
        clampf(&mut c.release_ms, 5.0, 5000.0);
        clampf(&mut c.makeup_db, 0.0, 24.0);

        let s = &mut self.singleband;
        clampf(&mut s.drive_db, -12.0, 12.0);
        clampf(&mut s.threshold_db, -50.0, 0.0);
        clampf(&mut s.ratio, 1.0, 20.0);
        clampf(&mut s.knee_db, 0.0, 24.0);
        clampf(&mut s.attack_ms, 0.1, 1000.0);
        clampf(&mut s.release_ms, 5.0, 5000.0);
        clampf(&mut s.output_db, -12.0, 12.0);

        let m = &mut self.mb3;
        m.bands_used = m.bands_used.clamp(2, 6);
        let mut last = 40.0f32;
        for f in m.crossovers_hz.iter_mut() {
            clampf(f, last * 1.25, 15000.0);
            last = *f;
        }
        m.bands.iter_mut().for_each(band);

        for b in self.equalizer.bands.iter_mut() {
            clampf(&mut b.freq_hz, 20.0, 15000.0);
            clampf(&mut b.gain_db, -18.0, 18.0);
            clampf(&mut b.q, 0.1, 10.0);
        }

        let t = &mut self.true_bass;
        clampf(&mut t.freq_hz, 40.0, 160.0);
        clampf(&mut t.amount_db, -30.0, 6.0);
        clampf(&mut t.sub_cut_db, 0.0, 18.0);
        clampf(&mut t.drive_db, 0.0, 24.0);

        let b = &mut self.bass_clipper;
        clampf(&mut b.freq_hz, 50.0, 300.0);
        clampf(&mut b.threshold_db, -18.0, 0.0);
        clampf(&mut b.harmonics_hz, 80.0, 1000.0);

        let o = &mut self.output_filter;
        if !o.highpass_hz.is_finite() || o.highpass_hz < 10.0 {
            o.highpass_hz = 0.0;
        }
        o.highpass_hz = o.highpass_hz.min(200.0);
        o.highpass_order = if o.highpass_order >= 4 { 4 } else { 2 };
        clampf(&mut o.lowpass_hz, 4000.0, 15000.0);

        let w = &mut self.stereo_delay;
        clampf(&mut w.delay_ms, 1.0, 30.0);
        clampf(&mut w.amount, 0.0, 1.0);
        clampf(&mut w.max_width, 0.05, 1.0);
        clampf(&mut w.low_hz, 50.0, 2000.0);
        let lo = w.low_hz * 2.0;
        clampf(&mut w.high_hz, lo, 15000.0);

        let r = &mut self.lr_reverb;
        clampf(&mut r.wet, 0.0, 1.0);
        clampf(&mut r.room_size, 0.0, 1.0);
        clampf(&mut r.damping, 0.0, 1.0);
        clampf(&mut r.predelay_ms, 0.0, 100.0);

        let h = &mut self.fm_hiss;
        clampf(&mut h.freq_hz, 2000.0, 14000.0);
        clampf(&mut h.reduction_db, 0.0, 30.0);
    }
}
