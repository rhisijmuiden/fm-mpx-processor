//! RDS group generation (IEC 62106): 0A (PS, AF, DI, TA/TP, PTY, M/S), 2A (RadioText),
//! 4A (clock time), 15A (Long PS, UTF-8). Produces a stream of bits at 1187.5 bit/s.
//!
//! The PS can also scroll: the encoder then swaps the 8-character name on a timer. A new
//! name only goes out from segment 0, so a receiver never sees two halves mixed.

use super::charset::to_rds_bytes;
use crate::config::{truncate_utf8, PsScrollMode, RdsConfig};

/// Duration of one group (104 bits at 1187.5 bit/s) in milliseconds.
pub const GROUP_MS: f64 = 104.0 * 1000.0 / 1187.5;

fn ms_to_groups(ms: f64) -> u32 {
    (ms / GROUP_MS).round().max(1.0) as u32
}

/// Text padded or cut to exactly 8 RDS bytes.
fn ps_bytes(text: &str) -> [u8; 8] {
    let mut out = [b' '; 8];
    for (d, s) in out.iter_mut().zip(to_rds_bytes(text)) {
        *d = s;
    }
    out
}

/// Split a text into PS frames for scrolling.
pub fn scroll_frames(text: &str, mode: PsScrollMode) -> Vec<[u8; 8]> {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.is_empty() {
        return vec![];
    }
    let chars: Vec<char> = text.chars().collect();
    if chars.len() <= 8 {
        return vec![ps_bytes(&center(&text))];
    }
    match mode {
        PsScrollMode::Char => {
            // A ticker: the text slides in from the right and out to the left.
            let mut padded: Vec<char> = vec![' '; 8];
            padded.extend(chars.iter());
            padded.extend(std::iter::repeat_n(' ', 8));
            padded.windows(8).skip(1).take(chars.len() + 7).map(|w| ps_bytes(&w.iter().collect::<String>())).collect()
        }
        PsScrollMode::Word => {
            let mut pages: Vec<String> = vec![];
            let mut line = String::new();
            for word in text.split(' ') {
                let w: Vec<char> = word.chars().collect();
                if w.len() > 8 {
                    // Long words are cut into pieces of 8.
                    if !line.is_empty() {
                        pages.push(std::mem::take(&mut line));
                    }
                    for c in w.chunks(8) {
                        pages.push(c.iter().collect());
                    }
                    continue;
                }
                let need = line.chars().count() + usize::from(!line.is_empty()) + w.len();
                if need > 8 {
                    pages.push(std::mem::take(&mut line));
                }
                if !line.is_empty() {
                    line.push(' ');
                }
                line.push_str(word);
            }
            if !line.is_empty() {
                pages.push(line);
            }
            pages.iter().map(|p| ps_bytes(&center(p))).collect()
        }
    }
}

fn center(s: &str) -> String {
    let n = s.chars().count().min(8);
    let left = (8 - n) / 2;
    format!("{}{}", " ".repeat(left), s)
}

/// Scrolling PS state.
#[derive(Default)]
struct Scroll {
    enabled: bool,
    mode: PsScrollMode,
    text: String,
    frames: Vec<[u8; 8]>,
    step_groups: u32,
    hold_groups: u32,
    /// Current frame; `frames.len()` means "show the normal PS".
    idx: usize,
    left: u32,
}

const POLY: u32 = 0x5B9; // x^10 + x^8 + x^7 + x^5 + x^4 + x^3 + 1
pub const OFFSET_A: u16 = 0x0FC;
pub const OFFSET_B: u16 = 0x198;
pub const OFFSET_C: u16 = 0x168;
pub const OFFSET_CP: u16 = 0x350;
pub const OFFSET_D: u16 = 0x1B4;

/// 10-bit CRC of a 16-bit information word.
pub fn checkword(info: u16) -> u16 {
    let mut reg: u32 = (info as u32) << 10;
    for bit in (10..26).rev() {
        if reg & (1 << bit) != 0 {
            reg ^= POLY << (bit - 10);
        }
    }
    (reg & 0x3FF) as u16
}

/// A 26-bit block: info word + (checkword XOR offset).
pub fn block(info: u16, offset: u16) -> u32 {
    ((info as u32) << 10) | (checkword(info) ^ offset) as u32
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Group(pub [u16; 4]);

impl Group {
    pub fn to_bits(self) -> [u32; 4] {
        [
            block(self.0[0], OFFSET_A),
            block(self.0[1], OFFSET_B),
            block(self.0[2], OFFSET_C),
            block(self.0[3], OFFSET_D),
        ]
    }
}

/// Mutable RDS state (the realtime thread owns one).
pub struct RdsEncoder {
    pi: u16,
    pty: u8,
    tp: bool,
    ta: bool,
    ms: bool,
    stereo: bool,
    /// The configured (static) PS.
    static_ps: [u8; 8],
    /// PS currently on air.
    ps: [u8; 8],
    /// Next PS, switched in at the start of a PS cycle.
    pending_ps: Option<[u8; 8]>,
    scroll: Scroll,
    lps: [u8; 32],
    lps_segments: usize,
    lps_seg: usize,
    rt: [u8; 64],
    rt_len: usize,
    rt_ab: bool,
    rt_text: String,
    af: Vec<u8>,
    ct: bool,
    ps_seg: usize,
    rt_seg: usize,
    af_idx: usize,
    seq: usize,
    last_ct_minute: i64,
    /// Bits of the current group, MSB first.
    bits: [u32; 4],
    bit_pos: usize,
}

impl RdsEncoder {
    pub fn new(cfg: &RdsConfig, stereo: bool) -> Self {
        let mut e = Self {
            pi: 0,
            pty: 0,
            tp: false,
            ta: false,
            ms: true,
            stereo,
            static_ps: [b' '; 8],
            ps: [b' '; 8],
            pending_ps: None,
            scroll: Scroll::default(),
            lps: [b' '; 32],
            lps_segments: 0,
            lps_seg: 0,
            rt: [b' '; 64],
            rt_len: 0,
            rt_ab: false,
            rt_text: String::new(),
            af: vec![],
            ct: true,
            ps_seg: 0,
            rt_seg: 0,
            af_idx: 0,
            seq: 0,
            last_ct_minute: -1,
            bits: [0; 4],
            bit_pos: 104,
        };
        e.set_config(cfg, stereo);
        e
    }

    pub fn set_config(&mut self, cfg: &RdsConfig, stereo: bool) {
        self.pi = u16::from_str_radix(cfg.pi.trim(), 16).unwrap_or(0x8201);
        self.pty = cfg.pty & 31;
        self.tp = cfg.tp;
        self.ta = cfg.ta;
        self.ms = cfg.ms;
        self.stereo = stereo;
        self.ct = cfg.ct;
        let ps = ps_bytes(&cfg.ps);
        let ps_changed = ps != self.static_ps;
        self.static_ps = ps;
        if self.ps == [b' '; 8] && self.pending_ps.is_none() {
            self.ps = ps; // first configuration: no need to wait
        }
        self.set_lps(&cfg.lps);
        let sc = &cfg.ps_scroll;
        let was = (self.scroll.enabled, self.scroll.mode);
        self.scroll.enabled = sc.enabled;
        self.scroll.mode = sc.mode;
        self.scroll.step_groups = ms_to_groups(sc.step_ms as f64);
        self.scroll.hold_groups = if sc.hold_s == 0 { 0 } else { ms_to_groups(sc.hold_s as f64 * 1000.0) };
        if was != (sc.enabled, sc.mode) {
            let t = std::mem::take(&mut self.scroll.text);
            self.set_scroll_text(&t);
        } else if ps_changed && self.showing_static() {
            self.pending_ps = Some(ps);
        }
        // AF method A: count code, then the frequencies. Filler 205 pads odd lists.
        self.af.clear();
        if !cfg.af_mhz.is_empty() {
            self.af.push(224 + cfg.af_mhz.len() as u8);
            for f in &cfg.af_mhz {
                self.af.push(((f - 87.5) * 10.0).round().clamp(1.0, 204.0) as u8);
            }
            if self.af.len() % 2 == 1 {
                self.af.push(205);
            }
        }
        if !cfg.dynamic_rt || self.rt_text.is_empty() {
            self.set_rt(&cfg.rt);
        }
    }

    /// PS currently on air (Latin-1 view of the RDS bytes, good enough for the meters).
    pub fn ps(&self) -> String {
        self.ps.iter().map(|&b| if b.is_ascii() { b as char } else { '?' }).collect()
    }

    pub fn lps(&self) -> String {
        let n = self.lps.iter().position(|&b| b == 0x0D).unwrap_or(self.lps_segments * 4);
        String::from_utf8_lossy(&self.lps[..n.min(32)]).trim_end().to_string()
    }

    /// Long PS: up to 32 bytes UTF-8, sent in group 15A. Empty switches it off.
    pub fn set_lps(&mut self, text: &str) {
        let text = truncate_utf8(text.trim(), 32);
        let b = text.as_bytes();
        let mut lps = [b' '; 32];
        lps[..b.len()].copy_from_slice(b);
        let len = if b.len() < 32 && !b.is_empty() {
            lps[b.len()] = 0x0D;
            b.len() + 1
        } else {
            b.len()
        };
        if lps != self.lps || len.div_ceil(4) != self.lps_segments {
            self.lps = lps;
            self.lps_segments = len.div_ceil(4);
            self.lps_seg = 0;
        }
    }

    fn showing_static(&self) -> bool {
        !self.scroll.enabled || self.scroll.idx >= self.scroll.frames.len()
    }

    /// Text for the scrolling PS (already rendered from its template). A new text restarts the run.
    pub fn set_scroll_text(&mut self, text: &str) {
        let text: String = text.chars().take(128).collect();
        if text == self.scroll.text && !self.scroll.frames.is_empty() {
            return;
        }
        self.scroll.text = text;
        self.scroll.frames =
            if self.scroll.enabled { scroll_frames(&self.scroll.text, self.scroll.mode) } else { vec![] };
        self.scroll.idx = 0;
        self.scroll.left = self.scroll.step_groups;
        let next = self.scroll.frames.first().copied().unwrap_or(self.static_ps);
        if next != self.ps {
            self.pending_ps = Some(next);
        } else {
            self.pending_ps = None;
        }
    }

    /// Advance the scroll timer by one group.
    fn tick_scroll(&mut self) {
        let s = &mut self.scroll;
        if !s.enabled || s.frames.is_empty() {
            return;
        }
        s.left = s.left.saturating_sub(1);
        if s.left > 0 {
            return;
        }
        let n = s.frames.len();
        s.idx += 1;
        if (s.idx == n && s.hold_groups == 0) || s.idx > n {
            s.idx = 0;
        }
        s.left = if s.idx == n { s.hold_groups } else { s.step_groups };
        let next = if s.idx == n { self.static_ps } else { s.frames[s.idx] };
        self.pending_ps = Some(next);
    }

    pub fn rt(&self) -> &str {
        &self.rt_text
    }

    /// Change RadioText. Toggles the A/B flag so receivers clear their display.
    pub fn set_rt(&mut self, text: &str) {
        let text: String = text.chars().take(64).collect();
        if text == self.rt_text {
            return;
        }
        self.rt_text = text.clone();
        let bytes = to_rds_bytes(&text);
        self.rt = [b' '; 64];
        let n = bytes.len().min(64);
        self.rt[..n].copy_from_slice(&bytes[..n]);
        self.rt_len = n;
        if n < 64 {
            self.rt[n] = 0x0D;
            self.rt_len = n + 1;
        }
        self.rt_ab = !self.rt_ab;
        self.rt_seg = 0;
    }

    fn block2_common(&self, group_type: u16, version_b: bool) -> u16 {
        (group_type << 12)
            | ((version_b as u16) << 11)
            | ((self.tp as u16) << 10)
            | ((self.pty as u16) << 5)
    }

    pub fn group_0a(&mut self) -> Group {
        let seg = self.ps_seg;
        if seg == 0 {
            if let Some(p) = self.pending_ps.take() {
                self.ps = p;
            }
        }
        // DI bits: segment 0 → d3 (dynamic PTY), 1 → d2 (compressed), 2 → d1 (artificial head), 3 → d0 (stereo).
        let di = if seg == 3 { self.stereo as u16 } else { 0 };
        let b2 = self.block2_common(0, false)
            | ((self.ta as u16) << 4)
            | ((self.ms as u16) << 3)
            | (di << 2)
            | seg as u16;
        let b3 = if self.af.is_empty() {
            (224 << 8) | 205 // "no AF" + filler
        } else {
            let a = self.af[self.af_idx] as u16;
            let b = self.af[self.af_idx + 1] as u16;
            if seg == 3 {
                self.af_idx = (self.af_idx + 2) % self.af.len();
            }
            (a << 8) | b
        };
        let b4 = ((self.ps[seg * 2] as u16) << 8) | self.ps[seg * 2 + 1] as u16;
        self.ps_seg = (seg + 1) % 4;
        Group([self.pi, b2, b3, b4])
    }

    pub fn group_2a(&mut self) -> Group {
        let seg = self.rt_seg;
        let b2 = self.block2_common(2, false) | ((self.rt_ab as u16) << 4) | seg as u16;
        let c = |i: usize| self.rt[seg * 4 + i] as u16;
        let b3 = (c(0) << 8) | c(1);
        let b4 = (c(2) << 8) | c(3);
        let segments = self.rt_len.div_ceil(4).max(1);
        self.rt_seg = (seg + 1) % segments;
        Group([self.pi, b2, b3, b4])
    }

    /// Long PS (15A): 8 segments of 4 UTF-8 bytes, segment address in the low 3 bits of block 2.
    pub fn group_15a(&mut self) -> Group {
        let seg = self.lps_seg;
        let b2 = self.block2_common(15, false) | seg as u16;
        let c = |i: usize| self.lps[seg * 4 + i] as u16;
        let b3 = (c(0) << 8) | c(1);
        let b4 = (c(2) << 8) | c(3);
        self.lps_seg = (seg + 1) % self.lps_segments.max(1);
        Group([self.pi, b2, b3, b4])
    }

    /// Clock time and date (4A) for a UTC time with a local offset in half hours.
    pub fn group_4a(&self, unix_utc: i64, offset_half_hours: i32) -> Group {
        let days = unix_utc.div_euclid(86_400);
        let mjd = (days + 40_587) as u32;
        let secs = unix_utc.rem_euclid(86_400);
        let hour = (secs / 3600) as u32;
        let minute = ((secs % 3600) / 60) as u32;
        let b2 = self.block2_common(4, false) | ((mjd >> 15) & 0x3) as u16;
        let b3 = (((mjd & 0x7FFF) << 1) | (hour >> 4)) as u16;
        let sign = if offset_half_hours < 0 { 1u32 } else { 0 };
        let off = offset_half_hours.unsigned_abs() & 0x1F;
        let b4 = (((hour & 0xF) << 12) | (minute << 6) | (sign << 5) | off) as u16;
        Group([self.pi, b2, b3, b4])
    }

    /// Group sequence: 0A 0A 2A repeating, or 0A 2A 0A 2A 0A 15A with a Long PS;
    /// 4A at the start of every minute.
    pub fn next_group(&mut self) -> Group {
        self.tick_scroll();
        if self.ct {
            let now = chrono::Utc::now();
            let minute = now.timestamp() / 60;
            if minute != self.last_ct_minute && now.timestamp() % 60 < 2 {
                self.last_ct_minute = minute;
                let off = chrono::Local::now().offset().local_minus_utc() / 1800;
                return self.group_4a(minute * 60, off);
            }
        }
        if self.lps_segments > 0 {
            self.seq = (self.seq + 1) % 6;
            match self.seq {
                5 => self.group_15a(),
                1 | 3 => self.group_2a(),
                _ => self.group_0a(),
            }
        } else {
            self.seq = (self.seq + 1) % 3;
            if self.seq == 2 { self.group_2a() } else { self.group_0a() }
        }
    }

    /// Next data bit (before differential encoding).
    pub fn next_bit(&mut self) -> u8 {
        if self.bit_pos >= 104 {
            self.bits = self.next_group().to_bits();
            self.bit_pos = 0;
        }
        let blk = self.bits[self.bit_pos / 26];
        let bit = (blk >> (25 - self.bit_pos % 26)) & 1;
        self.bit_pos += 1;
        bit as u8
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checkword_matches_spec_example() {
        // The code is linear and the remainder of a valid block equals its offset word.
        assert_eq!(checkword(0), 0);
        let a = checkword(0x1234);
        let b = checkword(0x00FF);
        assert_eq!(checkword(0x1234 ^ 0x00FF), a ^ b);
        let blk = block(0x8201, OFFSET_A);
        assert_eq!(blk >> 10, 0x8201);
        assert_eq!(remainder26(blk), OFFSET_A);
        // Generator polynomial itself must leave no remainder.
        assert_eq!(remainder26(POLY), 0);
    }

    fn remainder26(word: u32) -> u16 {
        let mut reg = word;
        for bit in (10..26).rev() {
            if reg & (1 << bit) != 0 {
                reg ^= POLY << (bit - 10);
            }
        }
        (reg & 0x3FF) as u16
    }

    #[test]
    fn ps_cycles_through_four_segments() {
        let cfg = RdsConfig { ps: "RADIO 1".into(), ..Default::default() };
        let mut e = RdsEncoder::new(&cfg, true);
        let mut ps = [0u8; 8];
        for _ in 0..4 {
            let g = e.group_0a();
            let seg = (g.0[1] & 3) as usize;
            ps[seg * 2] = (g.0[3] >> 8) as u8;
            ps[seg * 2 + 1] = g.0[3] as u8;
        }
        assert_eq!(&ps, b"RADIO 1 ");
    }

    fn read_ps(e: &mut RdsEncoder) -> [u8; 8] {
        let mut ps = [0u8; 8];
        for _ in 0..4 {
            let g = e.group_0a();
            let seg = (g.0[1] & 3) as usize;
            ps[seg * 2] = (g.0[3] >> 8) as u8;
            ps[seg * 2 + 1] = g.0[3] as u8;
        }
        ps
    }

    #[test]
    fn long_ps_in_group_15a() {
        let cfg = RdsConfig { lps: "Radio Schermer – 24/7 hits".into(), ..Default::default() };
        let mut e = RdsEncoder::new(&cfg, true);
        let want = "Radio Schermer – 24/7 hits".as_bytes();
        let mut got = [0u8; 32];
        let mut seen = 0;
        for _ in 0..200 {
            let g = e.next_group();
            if g.0[1] >> 11 == 15 << 1 {
                assert_eq!((g.0[1] >> 5) & 31, 10, "PTY in block 2");
                let seg = (g.0[1] & 7) as usize;
                got[seg * 4..seg * 4 + 4].copy_from_slice(&[(g.0[2] >> 8) as u8, g.0[2] as u8, (g.0[3] >> 8) as u8, g.0[3] as u8]);
                seen |= 1 << seg;
            }
        }
        let segs = (want.len() + 1).div_ceil(4);
        assert_eq!(seen, (1 << segs) - 1, "only the used segments are sent");
        assert_eq!(&got[..want.len()], want);
        assert_eq!(got[want.len()], 0x0D);
        assert_eq!(e.lps(), "Radio Schermer – 24/7 hits");
    }

    #[test]
    fn no_15a_without_long_ps() {
        let mut e = RdsEncoder::new(&RdsConfig { ct: false, ..Default::default() }, true);
        assert!((0..100).all(|_| e.next_group().0[1] >> 12 != 15));
    }

    #[test]
    fn long_ps_cut_on_char_boundary() {
        let mut e = RdsEncoder::new(&RdsConfig::default(), true);
        e.set_lps("ééééééééééééééééé"); // 17 × 2 bytes
        assert_eq!(e.lps().len(), 32);
        assert_eq!(e.lps_segments, 8);
    }

    #[test]
    fn word_pages() {
        let f = scroll_frames("Queen - Bohemian Rhapsody", PsScrollMode::Word);
        let s: Vec<String> = f.iter().map(|p| String::from_utf8_lossy(p).to_string()).collect();
        assert_eq!(s, ["Queen - ", "Bohemian", "Rhapsody"]);
        let f = scroll_frames("Supercalifragilistic", PsScrollMode::Word);
        assert_eq!(f.len(), 3);
        assert_eq!(&f[0], b"Supercal");
    }

    #[test]
    fn char_ticker() {
        let f = scroll_frames("ABCDEFGHIJ", PsScrollMode::Char);
        assert_eq!(&f[0], b"       A");
        assert_eq!(&f[7], b"ABCDEFGH");
        assert_eq!(&f[f.len() - 1], b"J       ");
        assert_eq!(f.len(), 17);
    }

    #[test]
    fn scroll_switches_only_on_segment_zero_and_returns_to_ps() {
        let mut cfg = RdsConfig { ps: "PILOT".into(), ct: false, ..Default::default() };
        cfg.ps_scroll.enabled = true;
        cfg.ps_scroll.step_ms = 1000;
        cfg.ps_scroll.hold_s = 2;
        let mut e = RdsEncoder::new(&cfg, true);
        e.set_scroll_text("Queen - Bohemian Rhapsody");
        // Collect complete PS cycles for ~12 s and check every one is a known frame.
        let frames = scroll_frames("Queen - Bohemian Rhapsody", PsScrollMode::Word);
        let mut seen = std::collections::BTreeSet::new();
        let mut ps = [0u8; 8];
        let mut mask = 0u8;
        for _ in 0..(12_000.0 / GROUP_MS) as usize {
            let g = e.next_group();
            if g.0[1] >> 11 == 0 {
                let seg = (g.0[1] & 3) as usize;
                if seg == 0 {
                    mask = 0;
                }
                ps[seg * 2] = (g.0[3] >> 8) as u8;
                ps[seg * 2 + 1] = g.0[3] as u8;
                mask |= 1 << seg;
                if mask == 15 {
                    assert!(frames.contains(&ps) || &ps == b"PILOT   ", "mixed PS {:?}", String::from_utf8_lossy(&ps));
                    seen.insert(ps);
                }
            }
        }
        assert_eq!(seen.len(), 4, "three pages and the station name");
    }

    #[test]
    fn scroll_off_keeps_static_ps() {
        let cfg = RdsConfig { ps: "PILOT".into(), ..Default::default() };
        let mut e = RdsEncoder::new(&cfg, true);
        e.set_scroll_text("Queen - Bohemian Rhapsody");
        assert_eq!(&read_ps(&mut e), b"PILOT   ");
    }

    #[test]
    fn ct_encodes_mjd() {
        let e = RdsEncoder::new(&RdsConfig::default(), true);
        // 2026-11-28 00:00 UTC
        let t = 1_795_824_000i64;
        let g = e.group_4a(t, 2);
        let mjd = (((g.0[1] & 3) as u32) << 15) | ((g.0[2] as u32) >> 1);
        assert_eq!(mjd as i64, t / 86_400 + 40_587);
    }
}
