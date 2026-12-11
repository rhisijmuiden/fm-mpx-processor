//! The extra processing modules, in three groups around the AGC and the main multiband:
//!
//! ```text
//! pre (before AGC):        declipper → PNR / delossifier → noise gate → phase EQ
//!                          → phase rotator → natural dynamics
//! post AGC (before MB):    post-AGC compressor → equalizer → True Bass
//! post MB (before 4× up):  multiband 3 → singleband compressor → stereo delay
//!                          → L−R reverb → FM hiss → bass clipper → output filter
//! ```
//! Everything runs at 48 kHz. A module that is off costs nothing. The output filter
//! sits before the final limiter and clipper, so the peak control after it is intact.

pub mod dynamics2;
pub mod repair;
pub mod spectral;
pub mod stereo;
pub mod tone;

use serde::Serialize;

use crate::config::ModulesConfig;
use dynamics2::{Compressor, MultibandN, NaturalDynamics};
use repair::{Declipper, NoiseGate};
use spectral::Spectral;
use stereo::{FmHiss, LrReverb, StereoDelay};
use tone::{eq_coefs, output_filter_coefs, phase_eq_coefs, rotator_coefs, BassClipper, Cascade, TrueBass};

/// Live values of the extra modules for the meters.
#[derive(Debug, Clone, Default, Serialize)]
pub struct ModuleMeters {
    /// Clipped peaks rebuilt per second.
    pub declip_per_s: f32,
    /// Mean PNR attenuation, dB.
    pub pnr_db: f32,
    /// Noise gate gain, dB (≤ 0).
    pub gate_db: f32,
    /// Largest transient boost, dB.
    pub dynamics_db: f32,
    pub post_agc_gr_db: f32,
    pub mb3_gr_db: [f32; 6],
    pub singleband_gr_db: f32,
    /// Stereo width (side / mid, 0 = mono).
    pub width: f32,
    /// FM hiss reduction, dB.
    pub hiss_db: f32,
    /// Fraction of samples the bass clipper touched (0–1).
    pub bass_clip: f32,
}

pub struct Modules {
    fs: f32,
    cfg: ModulesConfig,
    declip: Declipper,
    spectral: Spectral,
    gate: NoiseGate,
    phase_eq: Cascade,
    rotator: Cascade,
    nd: NaturalDynamics,
    post_agc: Compressor,
    eq: Cascade,
    true_bass: TrueBass,
    mb3: MultibandN,
    single: Compressor,
    widen: StereoDelay,
    reverb: LrReverb,
    hiss: FmHiss,
    bass_clip: BassClipper,
    out_filter: Cascade,
    declip_runs: u32,
    declip_samples: u32,
}

impl Modules {
    pub fn new(fs: f32, cfg: &ModulesConfig) -> Self {
        let mut m = Self {
            fs,
            cfg: cfg.clone(),
            declip: Declipper::new(&cfg.declipper),
            spectral: Spectral::new(fs, &cfg.pnr, &cfg.delossifier),
            gate: NoiseGate::new(fs, &cfg.noise_gate),
            phase_eq: Cascade::default(),
            rotator: Cascade::default(),
            nd: NaturalDynamics::new(fs, &cfg.natural_dynamics),
            post_agc: Compressor::new(fs),
            eq: Cascade::default(),
            true_bass: TrueBass::new(fs, &cfg.true_bass),
            mb3: MultibandN::new(fs, &cfg.mb3),
            single: Compressor::new(fs),
            widen: StereoDelay::new(fs, &cfg.stereo_delay),
            reverb: LrReverb::new(fs, &cfg.lr_reverb),
            hiss: FmHiss::new(fs, &cfg.fm_hiss),
            bass_clip: BassClipper::new(fs, &cfg.bass_clipper),
            out_filter: Cascade::default(),
            declip_runs: 0,
            declip_samples: 0,
        };
        m.set_config(cfg);
        m
    }

    pub fn set_config(&mut self, cfg: &ModulesConfig) {
        let fs = self.fs;
        self.cfg = cfg.clone();
        self.declip.set_config(&cfg.declipper);
        self.spectral.set_config(&cfg.pnr, &cfg.delossifier);
        self.gate.set_config(&cfg.noise_gate);
        self.phase_eq.set(&phase_eq_coefs(fs, &cfg.phase_eq));
        self.rotator.set(&rotator_coefs(fs, &cfg.phase_rotator));
        self.nd.set_config(&cfg.natural_dynamics);
        self.post_agc.set_post_agc(&cfg.post_agc);
        self.eq.set(&eq_coefs(fs, &cfg.equalizer));
        self.true_bass.set_config(&cfg.true_bass);
        self.mb3.set_config(&cfg.mb3);
        self.single.set_singleband(&cfg.singleband);
        self.widen.set_config(&cfg.stereo_delay);
        self.reverb.set_config(&cfg.lr_reverb);
        self.hiss.set_config(fs, &cfg.fm_hiss);
        self.bass_clip.set_config(&cfg.bass_clipper);
        self.out_filter.set(&output_filter_coefs(fs, &cfg.output_filter));
    }

    /// Before the AGC.
    pub fn pre(&mut self, l: &mut [f32], r: &mut [f32]) {
        let c = &self.cfg;
        if c.declipper.enabled {
            self.declip.process(l, r);
            self.declip_samples += l.len() as u32;
        }
        if c.pnr.enabled || c.delossifier.enabled {
            self.spectral.process(l, r);
        }
        if c.noise_gate.enabled {
            self.gate.process(l, r);
        }
        if c.phase_eq.enabled {
            self.phase_eq.process(l, r);
        }
        if c.phase_rotator.enabled {
            self.rotator.process(l, r);
        }
        if c.natural_dynamics.enabled {
            self.nd.process(l, r);
        }
    }

    /// After the AGC, before the main multiband.
    pub fn post_agc(&mut self, l: &mut [f32], r: &mut [f32]) {
        let c = &self.cfg;
        if c.post_agc.enabled {
            self.post_agc.process(l, r);
        }
        if c.equalizer.enabled && !self.eq.is_empty() {
            self.eq.process(l, r);
        }
        if c.true_bass.enabled {
            self.true_bass.process(l, r);
        }
    }

    /// After the main multiband, before the 4× upsampler, limiter and clipper.
    pub fn post_mb(&mut self, l: &mut [f32], r: &mut [f32]) {
        let c = &self.cfg;
        if c.mb3.enabled {
            self.mb3.process(l, r);
        }
        if c.singleband.enabled {
            self.single.process(l, r);
        }
        if c.stereo_delay.enabled {
            self.widen.process(l, r);
        }
        if c.lr_reverb.enabled {
            self.reverb.process(l, r);
        }
        if c.fm_hiss.enabled {
            self.hiss.process(l, r);
        }
        if c.bass_clipper.enabled {
            self.bass_clip.process(l, r);
        }
        if c.output_filter.enabled && !self.out_filter.is_empty() {
            self.out_filter.process(l, r);
        }
    }

    /// Meter values since the last call.
    pub fn meters(&mut self) -> ModuleMeters {
        let c = &self.cfg;
        self.declip_runs += self.declip.take_runs();
        let declip_per_s = if self.declip_samples > 0 { self.declip_runs as f32 * self.fs / self.declip_samples as f32 } else { 0.0 };
        if self.declip_samples as f32 > self.fs {
            self.declip_runs = 0;
            self.declip_samples = 0;
        }
        ModuleMeters {
            declip_per_s: if c.declipper.enabled { declip_per_s } else { 0.0 },
            pnr_db: if c.pnr.enabled { self.spectral.reduction_db } else { 0.0 },
            gate_db: if c.noise_gate.enabled { self.gate.gain_db() } else { 0.0 },
            dynamics_db: self.nd.take_boost(),
            post_agc_gr_db: self.post_agc.take_gr(),
            mb3_gr_db: if c.mb3.enabled { self.mb3.gain_reduction_db() } else { [0.0; 6] },
            singleband_gr_db: self.single.take_gr(),
            width: self.widen.width,
            hiss_db: if c.fm_hiss.enabled { self.hiss.reduction_db } else { 0.0 },
            bass_clip: self.bass_clip.take_activity(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn everything_on_stays_finite_and_bounded() {
        let mut cfg = ModulesConfig::default();
        cfg.declipper.enabled = true;
        cfg.pnr.enabled = true;
        cfg.delossifier.enabled = true;
        cfg.noise_gate.enabled = true;
        cfg.phase_eq.enabled = true;
        cfg.phase_rotator.enabled = true;
        cfg.natural_dynamics.enabled = true;
        cfg.post_agc.enabled = true;
        cfg.equalizer.enabled = true;
        cfg.equalizer.bands[2].enabled = true;
        cfg.equalizer.bands[2].gain_db = 4.0;
        cfg.true_bass.enabled = true;
        cfg.mb3.enabled = true;
        cfg.singleband.enabled = true;
        cfg.stereo_delay.enabled = true;
        cfg.lr_reverb.enabled = true;
        cfg.fm_hiss.enabled = true;
        cfg.bass_clipper.enabled = true;
        cfg.output_filter.enabled = true;
        cfg.sanitize();
        let mut m = Modules::new(48_000.0, &cfg);
        let mut seed = 9u32;
        let mut peak = 0.0f32;
        for b in 0..400 {
            let mut l = vec![0.0f32; 240];
            let mut r = vec![0.0f32; 240];
            for i in 0..240 {
                seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let n = (seed >> 8) as f32 / (1u32 << 24) as f32 * 2.0 - 1.0;
                let t = (b * 240 + i) as f32 / 48_000.0;
                l[i] = (0.6 * n + 0.4 * (2.0 * std::f32::consts::PI * 60.0 * t).sin()).clamp(-0.7, 0.7);
                r[i] = 0.5 * n;
            }
            m.pre(&mut l, &mut r);
            m.post_agc(&mut l, &mut r);
            m.post_mb(&mut l, &mut r);
            for v in l.iter().chain(r.iter()) {
                assert!(v.is_finite());
                peak = peak.max(v.abs());
            }
        }
        assert!(peak < 8.0, "peak {peak}");
        let mm = m.meters();
        assert!(mm.width.is_finite());
    }
}
