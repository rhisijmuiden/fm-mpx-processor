//! Audio input: direct push (Icecast source protocol) and SRT from a playout system,
//! Icecast/Shoutcast (MP3, AAC, HE-AAC via ffmpeg) with ICY metadata,
//! a backup stream and a local fallback file. Decoded audio is resampled to 48 kHz
//! with drift compensation and written to a lock-free ring buffer.

mod decode;
mod icy;
pub mod push;
pub mod srt;

use crate::config::{Decoder, InputConfig};
use crate::dsp::resampler::Resampler;
use crossbeam_channel::{bounded, Receiver, RecvTimeoutError, Sender};
use parking_lot::Mutex;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub use icy::StreamMeta;

pub const RING_SECONDS: usize = 12;

#[derive(Debug, Clone, Default, Serialize)]
pub struct InputStatus {
    /// "push", "srt", "primary", "backup", "file" or "none".
    pub source: String,
    pub url: String,
    pub connected: bool,
    pub codec: String,
    pub decoder: String,
    pub sample_rate: u32,
    pub channels: u16,
    pub station: String,
    pub now_playing: String,
    pub buffer_ms: u32,
    pub target_ms: u32,
    /// Current drift correction in ppm.
    pub drift_ppm: f32,
    pub reconnects: u64,
    pub last_error: String,
    /// Source chosen by hand ("push", "srt", "primary", "backup", "file"); empty = automatic.
    pub forced: String,
    pub push: push::PushStatus,
    pub srt: srt::SrtStatus,
}

/// Decoded audio from a pipeline: interleaved stereo f32 at `rate`.
pub(crate) enum Chunk {
    Audio { rate: u32, data: Vec<f32> },
    Info { codec: String, rate: u32, channels: u16, decoder: String },
    Meta(StreamMeta),
}

pub(crate) struct Pipeline {
    pub rx: Receiver<Chunk>,
    pub stop: Arc<AtomicBool>,
    pub child: Option<std::process::Child>,
}

impl Drop for Pipeline {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(mut c) = self.child.take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

pub struct InputHandle {
    pub status: Arc<Mutex<InputStatus>>,
    cfg_tx: Sender<InputConfig>,
    force_tx: Sender<String>,
}

impl InputHandle {
    pub fn set_config(&self, cfg: &InputConfig) {
        let _ = self.cfg_tx.try_send(cfg.clone());
    }

    /// Switch to a source by hand ("push", "srt", "primary", "backup", "file"), or back to
    /// automatic failover with "auto". A forced source that fails still fails over.
    pub fn force_source(&self, kind: &str) {
        let _ = self.force_tx.try_send(kind.to_string());
    }
}

pub fn ffmpeg_available() -> bool {
    std::process::Command::new("ffmpeg")
        .arg("-version")
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

/// Start the input thread. `meta_tx` receives stream titles for dynamic RadioText.
pub fn start(
    cfg: InputConfig,
    mut producer: rtrb::Producer<f32>,
    meta_tx: Sender<StreamMeta>,
) -> InputHandle {
    let status = Arc::new(Mutex::new(InputStatus { source: "none".into(), ..Default::default() }));
    let (cfg_tx, cfg_rx) = bounded::<InputConfig>(4);
    let (force_tx, force_rx) = bounded::<String>(4);
    let push_srv = push::PushServer::start(cfg.push.clone());
    let srt_srv = srt::SrtServer::start(cfg.srt.clone());
    let st = status.clone();
    let live = Live { push: push_srv.clone(), srt: srt_srv.clone() };
    std::thread::Builder::new()
        .name("pilot-input".into())
        .spawn(move || {
            let mut cfg = cfg;
            let has_ffmpeg = ffmpeg_available();
            let mut idx = 0usize;
            let mut primary_retry = Instant::now();
            let mut forced: Option<String> = None;
            loop {
                while let Ok(f) = force_rx.try_recv() {
                    forced = if f == "auto" { None } else { Some(f) };
                }
                while let Ok(c) = cfg_rx.try_recv() {
                    live.set_config(&c);
                    if source_changed(&cfg, &c) {
                        idx = 0;
                    }
                    cfg = c;
                }
                let sources = live.sources(&cfg);
                if sources.is_empty() {
                    {
                        let mut s = st.lock();
                        s.source = "none".into();
                        s.connected = false;
                    }
                    if let Ok(c) = cfg_rx.recv_timeout(Duration::from_millis(500)) {
                        live.set_config(&c);
                        cfg = c;
                        idx = 0;
                    }
                    continue;
                }
                if let Some(f) = &forced {
                    match sources.iter().position(|(k, _)| k == f) {
                        Some(i) => idx = i,
                        // A direct source picked by hand that is not connected (yet): wait for it.
                        None if (f == "push" || f == "srt") && live.enabled(f, &cfg) => {
                            st.lock().forced = f.clone();
                            {
                                let mut s = st.lock();
                                s.source = f.clone();
                                s.connected = false;
                            }
                            std::thread::sleep(Duration::from_millis(250));
                            continue;
                        }
                        None => forced = None,
                    }
                }
                if idx >= sources.len() {
                    idx = 0;
                }
                let (kind, url) = sources[idx].clone();
                let use_ffmpeg = match cfg.decoder {
                    Decoder::Ffmpeg => true,
                    Decoder::Native => false,
                    Decoder::Auto => has_ffmpeg,
                };
                let mut push_gen = None;
                let pipe = match kind {
                    "push" => match live.push.take() {
                        Some((info, reader)) => {
                            let gen = reader.gen;
                            push_gen = Some(gen);
                            let station = info.station.clone();
                            decode::open_reader(Box::new(reader), &info.codec, &info.station, use_ffmpeg).map(|(p, meta)| {
                                live.push.attach_meta(gen, meta, station);
                                (p, format!("push://{} → :{}{}", info.peer.ip(), cfg.push.port, cfg.push.mount))
                            })
                        }
                        None => Err(anyhow::anyhow!("push source went away")),
                    },
                    "srt" => Ok((live.srt.take(), format!("srt://:{}", cfg.srt.port))),
                    "file" => decode::open_file(&url, use_ffmpeg).map(|p| (p, url.clone())),
                    _ => decode::open_stream(&url, use_ffmpeg).map(|p| (p, redact(&url))),
                };
                {
                    let mut s = st.lock();
                    s.source = kind.into();
                    s.url = pipe.as_ref().map(|(_, u)| u.clone()).unwrap_or_else(|_| redact(&url));
                    s.connected = false;
                    s.target_ms = cfg.buffer_ms;
                    s.forced = forced.clone().unwrap_or_default();
                }
                tracing::info!(source = kind, url = %st.lock().url, ffmpeg = use_ffmpeg, "opening input");
                let result = match pipe {
                    Ok((p, _)) => run_pipeline(p, kind, push_gen, &mut cfg, &mut producer, &meta_tx, &st, &cfg_rx, &force_rx, &mut forced, &live, &mut primary_retry),
                    Err(e) => Err(e),
                };
                if let Some(g) = push_gen {
                    live.push.end(g);
                }
                match result {
                    Ok(Next::Reconfigure) | Ok(Next::RetryPrimary) => idx = 0,
                    Ok(Next::Force) => {
                        if forced.is_none() {
                            idx = 0;
                        }
                    }
                    Err(e) => {
                        tracing::warn!(source = kind, error = %e, "input failed");
                        let mut s = st.lock();
                        s.connected = false;
                        s.last_error = e.to_string();
                        s.reconnects += 1;
                        drop(s);
                        // A source picked by hand that fails: back to automatic failover.
                        forced = None;
                        if kind == "push" || kind == "srt" {
                            // A direct source that stops: fall back to the best remaining source.
                            idx = 0;
                            continue;
                        }
                        idx += 1;
                        if idx >= sources.len() {
                            idx = 0;
                            std::thread::sleep(Duration::from_secs(2));
                        }
                        if idx > 0 {
                            primary_retry = Instant::now() + Duration::from_secs(30);
                        }
                    }
                }
            }
        })
        .expect("spawn input thread");
    // Mirror the receivers' status into the input status.
    let st = status.clone();
    std::thread::Builder::new()
        .name("pilot-input-status".into())
        .spawn(move || loop {
            let p = push_srv.status.lock().clone();
            let r = srt_srv.status.lock().clone();
            {
                let mut s = st.lock();
                s.push = p;
                s.srt = r;
            }
            std::thread::sleep(Duration::from_millis(500));
        })
        .expect("spawn input status thread");
    InputHandle { status, cfg_tx, force_tx }
}

/// The direct receivers (push and SRT).
struct Live {
    push: Arc<push::PushServer>,
    srt: Arc<srt::SrtServer>,
}

impl Live {
    fn set_config(&self, c: &InputConfig) {
        self.push.set_config(&c.push);
        self.srt.set_config(&c.srt);
    }

    fn enabled(&self, kind: &str, c: &InputConfig) -> bool {
        match kind {
            "push" => c.push.enabled,
            "srt" => c.srt.enabled,
            _ => false,
        }
    }

    /// Sources in order of priority. Direct sources only appear while connected.
    fn sources(&self, cfg: &InputConfig) -> Vec<(&'static str, String)> {
        let mut v = Vec::new();
        if cfg.push.enabled && self.push.pending() {
            v.push(("push", String::new()));
        }
        if cfg.srt.enabled && self.srt.pending() {
            v.push(("srt", String::new()));
        }
        for (k, u) in [("primary", &cfg.url), ("backup", &cfg.backup_url), ("file", &cfg.fallback_file)] {
            if !u.trim().is_empty() {
                v.push((k, u.clone()));
            }
        }
        v
    }

    /// A direct source with a higher priority than `kind` is waiting.
    fn better_waiting(&self, kind: &str, cfg: &InputConfig) -> bool {
        let push = cfg.push.enabled && self.push.pending();
        let srt = cfg.srt.enabled && self.srt.pending();
        match kind {
            "push" => false,
            "srt" => push,
            _ => push || srt,
        }
    }
}

/// Settings that need the current source to be reopened.
fn source_changed(a: &InputConfig, b: &InputConfig) -> bool {
    a.url != b.url || a.backup_url != b.backup_url || a.fallback_file != b.fallback_file || a.decoder != b.decoder || a.push != b.push || a.srt != b.srt
}

enum Next {
    Reconfigure,
    RetryPrimary,
    Force,
}

#[allow(clippy::too_many_arguments)]
fn run_pipeline(
    pipe: Pipeline,
    kind: &str,
    push_gen: Option<u64>,
    cfg: &mut InputConfig,
    producer: &mut rtrb::Producer<f32>,
    meta_tx: &Sender<StreamMeta>,
    st: &Arc<Mutex<InputStatus>>,
    cfg_rx: &Receiver<InputConfig>,
    force_rx: &Receiver<String>,
    forced: &mut Option<String>,
    live: &Live,
    primary_retry: &mut Instant,
) -> anyhow::Result<Next> {
    let mut timeout = Duration::from_secs_f32(cfg.failover_s);
    let capacity = producer.buffer().capacity();
    let mut target = (cfg.buffer_ms as usize * 48 * 2).min(capacity * 3 / 4);
    let is_file = kind == "file";
    let mut rs: Option<(u32, Resampler)> = None;
    let mut rel = 1.0f64;
    let (mut l, mut r, mut ol, mut or) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    let mut last_audio = Instant::now();
    let mut got_audio = false;
    loop {
        if let Ok(c) = cfg_rx.try_recv() {
            live.set_config(&c);
            let reopen = source_changed(cfg, &c);
            *cfg = c;
            if reopen {
                return Ok(Next::Reconfigure);
            }
            // Timing and level changes apply without dropping the connection.
            timeout = Duration::from_secs_f32(cfg.failover_s);
            target = (cfg.buffer_ms as usize * 48 * 2).min(capacity * 3 / 4);
            st.lock().target_ms = cfg.buffer_ms;
        }
        if let Ok(f) = force_rx.try_recv() {
            let auto_here = f == "auto" && !live.better_waiting(kind, cfg) && matches!(kind, "push" | "srt" | "primary");
            if f == kind || auto_here {
                // Already on that source: keep the connection.
                *forced = if f == "auto" { None } else { Some(f) };
                st.lock().forced = forced.clone().unwrap_or_default();
                continue;
            }
            *forced = if f == "auto" { None } else { Some(f) };
            return Ok(Next::Force);
        }
        if forced.is_none() && live.better_waiting(kind, cfg) {
            tracing::info!(from = kind, "direct source connected, switching");
            return Ok(Next::RetryPrimary);
        }
        if let Some(g) = push_gen {
            if live.push.closed(g) {
                anyhow::bail!("push source disconnected");
            }
        }
        if kind == "srt" && got_audio && !live.srt.alive() {
            anyhow::bail!("SRT caller disconnected");
        }
        let on_fallback = forced.is_none() && matches!(kind, "backup" | "file");
        if on_fallback && got_audio && Instant::now() > *primary_retry {
            // Periodically try to get back to the primary stream.
            *primary_retry = Instant::now() + Duration::from_secs(60);
            if decode::probe_url(&cfg.url) {
                tracing::info!("primary input is back, switching");
                return Ok(Next::RetryPrimary);
            }
        }
        let chunk = match pipe.rx.recv_timeout(Duration::from_millis(250)) {
            Ok(c) => c,
            Err(RecvTimeoutError::Timeout) => {
                if last_audio.elapsed() > timeout {
                    anyhow::bail!("no audio for {:.0} s", timeout.as_secs_f32());
                }
                continue;
            }
            Err(RecvTimeoutError::Disconnected) => anyhow::bail!("stream ended"),
        };
        match chunk {
            Chunk::Info { codec, rate, channels, decoder } => {
                let mut s = st.lock();
                s.codec = codec;
                s.sample_rate = rate;
                s.channels = channels;
                s.decoder = decoder;
            }
            Chunk::Meta(m) => {
                {
                    let mut s = st.lock();
                    if !m.station.is_empty() {
                        s.station = m.station.clone();
                    }
                    if !m.title.is_empty() {
                        s.now_playing = m.title.clone();
                    }
                }
                let _ = meta_tx.try_send(m);
            }
            Chunk::Audio { rate, data } => {
                if data.is_empty() {
                    continue;
                }
                let peak = data.iter().fold(0.0f32, |a, &b| a.max(b.abs()));
                if peak > 1e-5 || is_file {
                    last_audio = Instant::now();
                }
                if !got_audio {
                    got_audio = true;
                    let mut s = st.lock();
                    s.connected = true;
                    s.last_error.clear();
                }
                if rs.as_ref().map(|(r0, _)| *r0 != rate).unwrap_or(true) {
                    rs = Some((rate, Resampler::new(rate as f64, 48_000.0)));
                }
                let resampler = &mut rs.as_mut().unwrap().1;
                // Drift control: keep the ring at the target fill.
                let fill = capacity - producer.slots();
                if !is_file {
                    let err = (fill as f64 - target as f64) / target as f64;
                    let want = 1.0 + (err * 0.002).clamp(-0.0005, 0.0005);
                    rel += (want - rel) * 0.01;
                    resampler.set_ratio_relative(rel);
                }
                l.clear();
                r.clear();
                for f in data.chunks_exact(2) {
                    l.push(f[0]);
                    r.push(f[1]);
                }
                ol.clear();
                or.clear();
                resampler.process(&l, &r, &mut ol, &mut or);
                // Files are paced by the buffer; live streams only block when the ring is full.
                let ceiling = if is_file { target } else { capacity };
                let mut i = 0;
                while i < ol.len() {
                    let fill = capacity - producer.slots();
                    if fill + 2 > ceiling {
                        std::thread::sleep(Duration::from_millis(5));
                        if !cfg_rx.is_empty() || !force_rx.is_empty() {
                            break;
                        }
                        continue;
                    }
                    let room = (ceiling - fill) / 2;
                    let n = room.min(ol.len() - i);
                    if let Ok(mut chunk) = producer.write_chunk_uninit(n * 2) {
                        let (a, b) = chunk.as_mut_slices();
                        let mut k = 0;
                        for slot in a.iter_mut().chain(b.iter_mut()) {
                            let j = i + k / 2;
                            slot.write(if k % 2 == 0 { ol[j] } else { or[j] });
                            k += 1;
                        }
                        unsafe { chunk.commit_all() };
                    }
                    i += n;
                }
                let fill = capacity - producer.slots();
                let mut s = st.lock();
                s.buffer_ms = (fill / 96) as u32;
                s.drift_ppm = ((rel - 1.0) * 1e6) as f32;
            }
        }
    }
}

/// Hide passwords in URLs for status output and logs.
pub fn redact(url: &str) -> String {
    if let Some(scheme_end) = url.find("://") {
        let rest = &url[scheme_end + 3..];
        if let Some(at) = rest.find('@') {
            let host = &rest[at + 1..];
            let user = rest[..at].split(':').next().unwrap_or("");
            return format!("{}://{}:***@{}", &url[..scheme_end], user, host);
        }
    }
    url.to_string()
}

#[cfg(test)]
mod tests {
    #[test]
    fn redacts_passwords() {
        assert_eq!(super::redact("icecast://source:geheim@host:8000/live"), "icecast://source:***@host:8000/live");
        assert_eq!(super::redact("http://host/stream"), "http://host/stream");
    }
}
