//! Import of Thimeo Stereo Tool presets (.sts) into the PILOT processing section.
//!
//! A .sts file is an INI file with a few thousand keys. Stereo Tool's algorithms are
//! not the same as ours, so this is a translation of the main controls (AGC, the
//! advanced multiband, final limiter and clipper drive) into our chain, meant as a
//! starting point. Everything else is reported as "not imported". The result is
//! never applied here: the caller shows it, saves it as a preset and loads it.

use crate::config::{BandConfig, Emphasis, ProcessingConfig};
use serde::Serialize;
use std::collections::HashMap;

/// Stereo Tool works on a 16-bit scale: 32768 is full scale.
const FULL: f32 = 32768.0;
/// Stereo Tool's default multiband threshold (8192, −12 dB) maps to our usual −22 dB.
const ST_DEFAULT_THR: f32 = 8192.0;
const OUR_DEFAULT_THR_DB: f32 = -22.0;
/// "Time to drop 86 %" is about 17 dB of gain reduction.
const DROP_86_DB: f32 = 17.0;

/// Sections that hold processing we do not have. Only reported when switched on.
const PROCESSING_SECTIONS: &[&str] = &[
    "Absolute Highs", "BS412", "Bass Boost", "Bass Clipper", "Bassmathijzer", "Basstardizer",
    "Declipper", "Delossifier", "Dequantizer", "Equalizer", "FM Hiss", "Low Level Boost",
    "Natural Dynamics 2", "Noise Gate", "Phase Equalizer", "Phase Rotator", "Post Agc Compressor",
    "Pre Compressor Bass", "Singleband Compressor", "Singleband Compressor 2", "Spectrum Bass Correction",
    "Spectrum Correction", "Stereo Delay", "Stereo L-R Reverb", "True Bass", "Multiband Compressor 3",
    "PNR", "Side Channels", "Output Filter",
];

#[derive(Debug, Clone, Serialize)]
pub struct Mapped {
    /// Our setting, e.g. `multiband.bands.0.threshold_db`.
    pub field: String,
    pub value: f32,
    /// The Stereo Tool key it came from (section / key).
    pub from: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Import {
    pub name: String,
    /// Stereo Tool version that wrote the file, when known.
    pub st_version: Option<String>,
    pub processing: ProcessingConfig,
    pub mapped: Vec<Mapped>,
    /// Stereo Tool sections that are switched on but have no equivalent here.
    pub skipped: Vec<String>,
    /// Short codes the UI translates (see proc.st.note.* in the locales).
    pub notes: Vec<String>,
    /// Number of bands of the Stereo Tool multiband (0 = multiband off).
    pub st_bands: usize,
}

#[derive(Debug, thiserror::Error, PartialEq)]
pub enum ImportError {
    #[error("not a Stereo Tool preset")]
    NotStereoTool,
}

type Ini = HashMap<String, HashMap<String, String>>;

/// Parse the INI text. Section and key names are kept as written, except that old
/// versions escape `%` as `%%` and files may use CRLF.
pub fn parse_ini(text: &str) -> Ini {
    let mut ini: Ini = HashMap::new();
    let mut cur = String::new();
    for raw in text.lines() {
        let line = raw.trim_end_matches('\r');
        let t = line.trim();
        if t.is_empty() || t.starts_with(';') || t.starts_with('#') {
            continue;
        }
        if t.starts_with('[') && t.ends_with(']') {
            cur = t[1..t.len() - 1].trim().to_string();
            ini.entry(cur.clone()).or_default();
            continue;
        }
        if let Some((k, v)) = line.split_once('=') {
            let k = k.trim().replace("%%", "%");
            ini.entry(cur.clone()).or_default().insert(k, v.trim().to_string());
        }
    }
    ini
}

/// Decode the file bytes: UTF-8 when valid, otherwise Windows-1252 (Stereo Tool's default).
pub fn decode(bytes: &[u8]) -> String {
    match std::str::from_utf8(bytes) {
        Ok(s) => s.trim_start_matches('\u{feff}').to_string(),
        Err(_) => bytes.iter().map(|&b| cp1252(b)).collect(),
    }
}

fn cp1252(b: u8) -> char {
    const HI: [char; 32] = [
        '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}',
        '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ',
    ];
    match b {
        0x80..=0x9f => HI[(b - 0x80) as usize],
        _ => b as char,
    }
}

fn db(lin: f32) -> f32 {
    20.0 * lin.max(1e-9).log10()
}

struct Reader<'a> {
    ini: &'a Ini,
    mapped: Vec<Mapped>,
}

impl<'a> Reader<'a> {
    fn num(&self, sec: &str, key: &str) -> Option<f32> {
        self.ini.get(sec)?.get(key)?.trim().parse::<f32>().ok().filter(|v| v.is_finite())
    }
    fn on(&self, sec: &str, key: &str) -> Option<bool> {
        self.num(sec, key).map(|v| v != 0.0)
    }
    fn note(&mut self, field: impl Into<String>, value: f32, sec: &str, key: &str) {
        self.mapped.push(Mapped { field: field.into(), value: (value * 100.0).round() / 100.0, from: format!("{sec} / {key}") });
    }
}

/// Stereo Tool writes some release times in seconds although the key says ms. Values
/// that would be absurdly fast (< 20 ms for 10 dB) are read as seconds.
fn release_ms(v: f32) -> f32 {
    if v < 20.0 { v * 1000.0 } else { v }
}

pub fn convert(bytes: &[u8], filename: &str, current_emphasis: Emphasis) -> Result<Import, ImportError> {
    let ini = parse_ini(&decode(bytes));
    let known = ["Pre Compressor", "Multiband Compressor 5", "Stereo Tool Configuration", "Preset info", "ST Preset Info", "FM Transmitter"];
    if !known.iter().any(|s| ini.contains_key(*s)) {
        return Err(ImportError::NotStereoTool);
    }
    let mut r = Reader { ini: &ini, mapped: vec![] };
    let mut notes = vec!["approximation".to_string()];
    let mut p = ProcessingConfig { emphasis: current_emphasis, ..ProcessingConfig::default() };

    // ---------------------------------------------------------------- AGC
    let s = "Pre Compressor";
    if ini.contains_key(s) {
        if let Some(on) = r.on(s, "Enabled") {
            p.agc.enabled = on;
            r.note("agc.enabled", on as u8 as f32, s, "Enabled");
        }
        if let Some(a) = r.num(s, "Attack (time to drop 86% in ms)").filter(|v| *v > 0.0) {
            p.agc.attack_db_s = (DROP_86_DB * 1000.0 / a).clamp(0.3, 20.0);
            r.note("agc.attack_db_s", p.agc.attack_db_s, s, "Attack (time to drop 86% in ms)");
        }
        if let Some(v) = r.num(s, "Release (time to rise 10 dB in ms)").filter(|v| *v > 0.01) {
            p.agc.release_db_s = (10_000.0 / release_ms(v)).clamp(0.3, 10.0);
            r.note("agc.release_db_s", p.agc.release_db_s, s, "Release (time to rise 10 dB in ms)");
        }
        if let Some(g) = r.num(s, "Gate level").filter(|v| *v > 0.0) {
            p.agc.gate_db = db(g / FULL).clamp(-80.0, -20.0);
            r.note("agc.gate_db", p.agc.gate_db, s, "Gate level");
        }
    } else {
        notes.push("no_agc".into());
    }

    // ---------------------------------------------------------------- multiband
    let s = "Multiband Compressor 5";
    let mut st_bands = 0;
    if r.on(s, "Enabled") == Some(true) {
        let n = r.num(s, "Number of bands").map(|v| v as usize).unwrap_or(5).clamp(2, 9);
        st_bands = n;
        // "Center frequency band i" is the upper edge of band i; the last one is unused.
        let mut xo: Vec<f32> = (1..n).filter_map(|i| r.num(s, &format!("Center frequency band {i}"))).collect();
        xo.retain(|f| (20.0..20_000.0).contains(f));
        xo.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let ours = pick_crossovers(&xo);
        p.multiband.crossovers_hz = ours;
        for (i, f) in ours.iter().enumerate() {
            r.mapped.push(Mapped { field: format!("multiband.crossovers_hz.{i}"), value: f.round(), from: format!("{s} / Center frequency band *") });
        }
        if xo.len() != 4 {
            notes.push(if n > 5 { "bands_merged" } else { "bands_split" }.into());
        }
        let drive_db = r.num(s, "Drive").filter(|v| *v > 0.0).map(db).unwrap_or(0.0);
        // Edges of the Stereo Tool bands, to find which band covers each of ours.
        let mut edges = vec![20.0f32];
        edges.extend(xo.iter().copied());
        edges.push(20_000.0);
        for (bi, band) in p.multiband.bands.iter_mut().enumerate() {
            let lo = if bi == 0 { 20.0 } else { ours[bi - 1] };
            let hi = if bi == 4 { 20_000.0 } else { ours[bi] };
            let mid = (lo * hi).sqrt();
            let k = (0..edges.len() - 1).find(|&j| mid >= edges[j] && mid < edges[j + 1]).unwrap_or(edges.len() - 2) + 1;
            let mut b = BandConfig::default();
            let key = |name: &str| format!("{name} band {k}");
            if let Some(t) = r.num(s, &key("Threshold level")).filter(|v| *v > 0.0) {
                b.threshold_db = (OUR_DEFAULT_THR_DB + db(t / ST_DEFAULT_THR) - drive_db).clamp(-60.0, 0.0);
                r.note(format!("multiband.bands.{bi}.threshold_db"), b.threshold_db, s, &key("Threshold level"));
            }
            if let Some(v) = r.num(s, &key("Ratio")).filter(|v| *v > 0.0) {
                b.ratio = v.clamp(1.0, 20.0);
                r.note(format!("multiband.bands.{bi}.ratio"), b.ratio, s, &key("Ratio"));
            }
            if let Some(v) = r.num(s, &key("Knee")) {
                b.knee_db = v.clamp(0.0, 24.0);
                r.note(format!("multiband.bands.{bi}.knee_db"), b.knee_db, s, &key("Knee"));
            }
            if let Some(v) = r.num(s, &key("Attack (time to drop 86% in ms)")).filter(|v| *v > 0.0) {
                // 86 % is about two time constants.
                b.attack_ms = (v / 2.0).clamp(0.1, 500.0);
                r.note(format!("multiband.bands.{bi}.attack_ms"), b.attack_ms, s, &key("Attack (time to drop 86% in ms)"));
            }
            // 0.001 is what Stereo Tool writes for an unused band: keep our default then.
            if let Some(v) = r.num(s, &key("Release (time to rise 10 dB in ms)")).filter(|v| *v > 0.01) {
                b.release_ms = release_ms(v).clamp(5.0, 5000.0);
                r.note(format!("multiband.bands.{bi}.release_ms"), b.release_ms, s, &key("Release (time to rise 10 dB in ms)"));
            }
            if let Some(v) = r.num(s, &key("Output Level")).filter(|v| *v > 0.0) {
                b.gain_db = db(v).clamp(-24.0, 12.0);
                r.note(format!("multiband.bands.{bi}.gain_db"), b.gain_db, s, &key("Output Level"));
            }
            *band = b;
        }
    } else {
        p.multiband.enabled = false;
        r.mapped.push(Mapped { field: "multiband.enabled".into(), value: 0.0, from: format!("{s} / Enabled") });
        if r.on("Multiband Compressor", "Enabled") == Some(true) {
            notes.push("old_multiband".into());
        }
    }

    // ---------------------------------------------------------------- limiter & clipper
    let s = "Final Limiter";
    if r.on(s, "Enabled") == Some(true) {
        if let Some(v) = r.num(s, "Pre-amp").filter(|v| *v > 0.0) {
            p.limiter.drive_db = db(v).clamp(-12.0, 12.0);
            r.note("limiter.drive_db", p.limiter.drive_db, s, "Pre-amp");
        }
    }
    let s = "Common";
    if r.on(s, "Extra loudness - Enabled") == Some(true) {
        if let Some(v) = r.num(s, "Extra loudness").filter(|v| *v > 0.0) {
            p.clipper.drive_db = db(v).clamp(-6.0, 9.0);
            r.note("clipper.drive_db", p.clipper.drive_db, s, "Extra loudness");
        }
    }

    // Emphasis follows the station (50 µs in Europe), not the preset.
    if let Some(t) = r.num("FM Transmitter", "Pre-emphasis time") {
        let theirs = if t >= 70.0 { Emphasis::Us75 } else { Emphasis::Us50 };
        if theirs != current_emphasis && current_emphasis != Emphasis::Off {
            notes.push("emphasis_kept".into());
        }
    }

    let mut skipped: Vec<String> = PROCESSING_SECTIONS
        .iter()
        .filter(|sec| r.on(sec, "Enabled") == Some(true) || r.on(sec, "Highs On") == Some(true))
        .map(|s| s.to_string())
        .collect();
    skipped.sort();

    let name = ini
        .get("Preset info")
        .and_then(|m| m.get("Name"))
        .filter(|n| !n.trim().is_empty() && n.as_str() != "Imported from Stereo Tool")
        .cloned()
        .unwrap_or_else(|| {
            let stem = filename.rsplit(['/', '\\']).next().unwrap_or(filename);
            stem.trim_end_matches(".sts").trim_end_matches(".STS").to_string()
        });
    let name: String = name.trim().chars().take(64).collect();
    let name = if name.is_empty() { "Stereo Tool".to_string() } else { name };
    let st_version = ["Preset info", "ST Preset Info"]
        .iter()
        .find_map(|s| ini.get(*s).and_then(|m| m.get("Software version")).cloned());

    Ok(Import { name, st_version, processing: p, mapped: r.mapped, skipped, notes, st_bands })
}

/// Choose our four crossovers from Stereo Tool's. With more than four we take the
/// ones closest (in octaves) to our default layout; with fewer we keep all of theirs
/// and fill in from our defaults where there is room.
pub fn pick_crossovers(theirs: &[f32]) -> [f32; 4] {
    let default = ProcessingConfig::default().multiband.crossovers_hz;
    let oct = |a: f32, b: f32| (a / b).log2().abs();
    let mut chosen: Vec<f32> = if theirs.len() > 4 {
        let mut pool = theirs.to_vec();
        let mut out = vec![];
        for d in default {
            let (i, _) = pool.iter().enumerate().min_by(|a, b| oct(*a.1, d).partial_cmp(&oct(*b.1, d)).unwrap()).unwrap();
            out.push(pool.remove(i));
        }
        out
    } else {
        let mut out = theirs.to_vec();
        let mut fill: Vec<f32> = default.to_vec();
        // Fill the defaults that are furthest from any of theirs first.
        fill.sort_by(|a, b| {
            let da = out.iter().map(|x| oct(*x, *a)).fold(f32::MAX, f32::min);
            let db = out.iter().map(|x| oct(*x, *b)).fold(f32::MAX, f32::min);
            db.partial_cmp(&da).unwrap()
        });
        for d in fill {
            if out.len() >= 4 {
                break;
            }
            out.push(d);
        }
        out
    };
    chosen.sort_by(|a, b| a.partial_cmp(b).unwrap());
    // Same rules as Config::sanitize: at least 40 Hz × 1.25 and 1.25 apart.
    let mut last = 40.0f32;
    let mut out = [0.0f32; 4];
    for (i, f) in chosen.into_iter().enumerate() {
        out[i] = f.max(last * 1.25).min(15_000.0);
        last = out[i];
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::Config;

    const SAMPLE: &str = "[Preset info]\r\nName=Club Loud\r\nSoftware version=10.10\r\n\
[Pre Compressor]\r\nEnabled=1\r\nAttack (time to drop 86%% in ms)=1700\r\nRelease (time to rise 10 dB in ms)=2000\r\nGate level=1041\r\n\
[Multiband Compressor 5]\r\nEnabled=1\r\nNumber of bands=4\r\nDrive=2\r\n\
Center frequency band 1=100\r\nCenter frequency band 2=400\r\nCenter frequency band 3=2500\r\nCenter frequency band 4=18000\r\n\
Threshold level band 1=8192\r\nRatio band 1=1000\r\nAttack (time to drop 86% in ms) band 1=40\r\nRelease (time to rise 10 dB in ms) band 1=0.5\r\nOutput Level band 1=1\r\n\
Threshold level band 4=4096\r\nRatio band 4=3\r\n\
[Final Limiter]\r\nEnabled=1\r\nPre-amp=2\r\n\
[Common]\r\nExtra loudness - Enabled=1\r\nExtra loudness=1.4125\r\n\
[True Bass]\r\nEnabled=1\r\n\
[FM Transmitter]\r\nPre-emphasis time=75\r\n";

    #[test]
    fn parses_and_maps_main_controls() {
        let im = convert(SAMPLE.as_bytes(), "x.sts", Emphasis::Us50).unwrap();
        assert_eq!(im.name, "Club Loud");
        assert_eq!(im.st_version.as_deref(), Some("10.10"));
        let p = &im.processing;
        assert!(p.agc.enabled);
        assert!((p.agc.attack_db_s - 10.0).abs() < 0.01);
        assert!((p.agc.release_db_s - 5.0).abs() < 0.01);
        assert!((p.agc.gate_db + 29.96).abs() < 0.1);
        assert!(p.multiband.enabled);
        assert_eq!(im.st_bands, 4);
        // Their three crossovers plus one of ours (6 kHz is furthest from theirs).
        assert_eq!(p.multiband.crossovers_hz, [100.0, 400.0, 2500.0, 6000.0]);
        let b0 = &p.multiband.bands[0];
        assert!((b0.threshold_db - (-22.0 - 6.02)).abs() < 0.05, "{}", b0.threshold_db);
        assert_eq!(b0.ratio, 20.0);
        assert_eq!(b0.attack_ms, 20.0);
        assert_eq!(b0.release_ms, 500.0);
        // Our bands 4 and 5 both fall in their band 4.
        assert_eq!(p.multiband.bands[3].ratio, 3.0);
        assert_eq!(p.multiband.bands[4].ratio, 3.0);
        assert!((p.limiter.drive_db - 6.02).abs() < 0.05);
        assert!((p.clipper.drive_db - 3.0).abs() < 0.05);
        assert_eq!(p.emphasis, Emphasis::Us50);
        assert!(im.notes.contains(&"emphasis_kept".to_string()));
        assert!(im.notes.contains(&"bands_split".to_string()));
        assert_eq!(im.skipped, vec!["True Bass".to_string()]);
    }

    #[test]
    fn result_is_within_safe_ranges() {
        let im = convert(SAMPLE.as_bytes(), "x.sts", Emphasis::Us50).unwrap();
        let mut c = Config { processing: im.processing, ..Config::default() };
        assert!(c.sanitize().is_empty(), "import must produce values sanitize accepts");
    }

    #[test]
    fn many_bands_are_merged() {
        let x = pick_crossovers(&[40.0, 100.0, 210.0, 420.0, 850.0, 1750.0, 3600.0, 7350.0]);
        assert_eq!(x, [100.0, 420.0, 1750.0, 7350.0]);
    }

    #[test]
    fn multiband_off_and_name_from_file() {
        let im = convert(b"[Pre Compressor]\nEnabled=0\n[Multiband Compressor 5]\nEnabled=0\n", "C:\\presets\\Morning.sts", Emphasis::Us50).unwrap();
        assert_eq!(im.name, "Morning");
        assert!(!im.processing.agc.enabled);
        assert!(!im.processing.multiband.enabled);
    }

    #[test]
    fn rejects_other_files() {
        assert_eq!(convert(b"hello=world\n", "a.txt", Emphasis::Us50).unwrap_err(), ImportError::NotStereoTool);
    }

    #[test]
    fn windows_1252_names() {
        let mut b = b"[Preset info]\nName=Caf".to_vec();
        b.push(0xe9);
        b.extend_from_slice(b"\n");
        assert_eq!(convert(&b, "a.sts", Emphasis::Us50).unwrap().name, "Café");
    }
}
