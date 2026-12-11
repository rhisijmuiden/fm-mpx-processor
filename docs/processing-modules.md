# Extra processing modules (v0.3.6)

PILOT has 17 extra modules on top of the base chain (AGC, 5-band multiband, limiter,
clipper). They are PILOT's own implementations with public DSP techniques; the names
follow the Stereo Tool modules so a `.sts` preset can be translated, but no Stereo Tool
code or algorithm is copied. Every module is **off by default**: an existing
configuration or preset sounds the same and costs no extra CPU.

Settings live under `processing.modules.<id>` (see `engine/src/modules_config.rs`), the
DSP under `engine/src/dsp/modules/`, the web interface under Processing → Modules.

## Place in the chain (all at 48 kHz)

```text
input → trim → DC block
  → declipper → PNR / delossifier → noise gate → phase EQ → phase rotator → natural dynamics
  → AGC
  → post-AGC compressor → equalizer → True Bass
  → 5-band multiband
  → multiband 3 → singleband compressor → stereo delay → L−R reverb → FM hiss
  → bass clipper → output filter
  → 4× up → pre-emphasis → limiter → clipper → 15 kHz LPF → stereo encoder → BS.412 → safety limiter
```

The output filter sits before the final limiter and clipper so the peak control after
it is untouched. The 75 kHz and +3 dBr limits are enforced after all modules.

## Modules

| Id | Group | Technique |
|---|---|---|
| `declipper` | Repair | Detects flat runs near the recent peak (2–48 samples), rebuilds them with a cubic through the neighbouring samples; never lower than the clipped value, at most `max_restore_db` higher. 1.3 ms delay. |
| `pnr` | Repair | STFT (512 points, 50 % overlap) with a minimum-statistics noise floor per bin and a smoothed Wiener gain, floor = `reduction_db`. 10.7 ms delay, shared with the delossifier. |
| `delossifier` | Repair | Same STFT: fills spectral holes above `min_freq_hz` with noise shaped to the local envelope, smooths frame-to-frame jumps of high bins. |
| `noise_gate` | Repair | Stereo-linked peak gate with hysteresis, hold and a limited range. |
| `phase_eq` | Tone | Up to 4 second-order allpass sections (frequency, Q). |
| `phase_rotator` | Tone | 1–8 identical low-Q allpass stages around one frequency. |
| `natural_dynamics` | Dynamics | Three Linkwitz-Riley bands; a band is turned up by the amount its fast envelope rises above its slow one (transient restoration), max `max_db`. |
| `post_agc` | Dynamics | Wideband soft-knee compressor after the AGC. |
| `equalizer` | Tone | 8 RBJ biquads: peak, low/high shelf, low/high-pass. |
| `true_bass` | Bass | Rectifier + soft saturator on the deep bass give 2nd/3rd harmonics, band-limited and mixed in; optional low-shelf sub cut. |
| `mb3` | Dynamics | Second multiband with 2–6 bands, LR4 crossovers and allpass compensation (flat when idle). |
| `singleband` | Dynamics | Wideband compressor with drive and output after the multibands. |
| `stereo_delay` | Stereo | Delayed, band-limited mid added to the side signal (Lauridsen/Haas); backs off above `max_width`. Mono sum unchanged. |
| `lr_reverb` | Stereo | Schroeder/Moorer reverb (6 damped combs, 3 allpasses) fed by mid, added to side only. Mono sum unchanged. |
| `fm_hiss` | Stereo | LR4-split of the side signal; highs above `freq_hz` lowered, in dynamic mode only while they are quiet. Mono sum unchanged. |
| `bass_clipper` | Bass | LR4 split, soft clip of the bass band, clip error through a first-order low-pass. |
| `output_filter` | Output | Butterworth high-pass (2nd/4th order, 0 = off) and 4th-order low-pass (15 kHz = off). |

## Stereo Tool import

`engine/src/stereotool.rs` switches a module on when the same section is enabled in the
`.sts` file and translates its main controls (for example bass clipper threshold and
frequencies, phase rotator frequency and stages, parametric EQ bands, Multiband
Compressor 3 crossovers and bands, singleband compressor, stereo delay, reverb, output
filter). Drawn curves (Stereo Tool's graphic EQ and phase EQ) cannot be translated; the
import says so in its notes.

## CPU

Measured with `pilot render` on 20 s of audio: all 17 modules on adds about 18 % to the
processing time of the base chain. Modules that are off cost nothing.
