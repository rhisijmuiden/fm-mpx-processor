//! Direct SRT input: ffmpeg runs as SRT listener (caller mode on the playout side)
//! and decodes whatever arrives (MPEG-TS with MP2, AAC, Opus, PCM …) to 48 kHz f32.
//! The receiver keeps running in the background; the input thread picks it up as a
//! source as soon as audio flows.

use super::{decode, Chunk, Pipeline};
use crate::config::SrtConfig;
use crossbeam_channel::{bounded, Receiver, Sender};
use parking_lot::Mutex;
use serde::Serialize;
use std::io::{BufRead, BufReader, Read};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Audio newer than this counts as "a caller is connected".
const ALIVE_MS: u64 = 1_500;

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct SrtStatus {
    pub listening: bool,
    pub endpoint: String,
    pub connected: bool,
    pub encrypted: bool,
    pub error: String,
}

pub struct SrtServer {
    cfg: Mutex<SrtConfig>,
    tx: Sender<Chunk>,
    rx: Receiver<Chunk>,
    last_audio: Arc<AtomicU64>,
    pub status: Mutex<SrtStatus>,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Problems with the settings that keep the receiver off.
pub fn config_error(c: &SrtConfig) -> Option<String> {
    let n = c.passphrase.chars().count();
    if n > 0 && n < 10 {
        return Some("passphrase must be 10–79 characters".into());
    }
    if c.passphrase.contains(['&', '?', '#', '%', ' ']) {
        return Some("passphrase may not contain & ? # % or spaces".into());
    }
    None
}

/// The ffmpeg input URL. Latency is given to ffmpeg in microseconds.
fn srt_url(c: &SrtConfig) -> String {
    let mut u = format!("srt://{}:{}?mode=listener&transtype=live&latency={}", c.bind, c.port, c.latency_ms as u64 * 1000);
    if !c.passphrase.is_empty() {
        u.push_str("&pbkeylen=16&passphrase=");
        u.push_str(&c.passphrase);
    }
    u
}

impl SrtServer {
    pub fn start(cfg: SrtConfig) -> Arc<Self> {
        // ~2 s of 100 ms chunks; older audio is dropped while nobody reads.
        let (tx, rx) = bounded::<Chunk>(20);
        let srv = Arc::new(Self {
            cfg: Mutex::new(cfg),
            tx,
            rx,
            last_audio: Arc::new(AtomicU64::new(0)),
            status: Mutex::new(SrtStatus::default()),
        });
        let s = srv.clone();
        std::thread::Builder::new().name("pilot-srt".into()).spawn(move || s.run()).expect("spawn srt receiver");
        srv
    }

    pub fn set_config(&self, cfg: &SrtConfig) {
        let mut c = self.cfg.lock();
        if *c != *cfg {
            *c = cfg.clone();
        }
    }

    /// A caller is connected and audio is flowing.
    pub fn alive(&self) -> bool {
        self.cfg.lock().enabled && now_ms().saturating_sub(self.last_audio.load(Ordering::Relaxed)) < ALIVE_MS
    }

    pub fn pending(&self) -> bool {
        self.alive()
    }

    /// Hand the receiver's audio to the input thread as a pipeline.
    pub(crate) fn take(&self) -> Pipeline {
        while self.rx.try_recv().is_ok() {}
        let _ = self.tx.try_send(Chunk::Info { codec: "srt".into(), rate: 48_000, channels: 2, decoder: "ffmpeg".into() });
        Pipeline { rx: self.rx.clone(), stop: Arc::new(AtomicBool::new(false)), child: None }
    }

    fn run(self: Arc<Self>) {
        let has_ffmpeg = super::ffmpeg_available();
        loop {
            let cfg = self.cfg.lock().clone();
            if !cfg.enabled {
                *self.status.lock() = SrtStatus::default();
                std::thread::sleep(Duration::from_millis(300));
                continue;
            }
            let err = if !has_ffmpeg { Some("ffmpeg is not installed".to_string()) } else { config_error(&cfg) };
            if let Some(e) = err {
                *self.status.lock() = SrtStatus { error: e, ..Default::default() };
                std::thread::sleep(Duration::from_millis(500));
                continue;
            }
            {
                let mut s = self.status.lock();
                s.listening = true;
                s.connected = false;
                s.endpoint = format!("udp :{}", cfg.port);
                s.encrypted = !cfg.passphrase.is_empty();
            }
            let started = Instant::now();
            let result = self.session(&cfg);
            let mut s = self.status.lock();
            s.connected = false;
            match result {
                Ok(msg) => s.error = msg,
                Err(e) => {
                    tracing::warn!(error = %e, "srt receiver");
                    s.error = e.to_string();
                }
            }
            drop(s);
            // Don't spin when ffmpeg fails right away (port in use, no SRT support).
            if started.elapsed() < Duration::from_secs(2) {
                std::thread::sleep(Duration::from_secs(3));
            }
        }
    }

    /// Run one ffmpeg listener until the caller leaves or the settings change.
    fn session(&self, cfg: &SrtConfig) -> anyhow::Result<String> {
        let url = srt_url(cfg);
        let mut child = decode::ffmpeg_cmd(&["-i", &url])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        tracing::info!(port = cfg.port, encrypted = !cfg.passphrase.is_empty(), "srt receiver listening");
        let mut stdout = child.stdout.take().unwrap();
        let stderr = child.stderr.take().unwrap();
        let last_err = Arc::new(Mutex::new(String::new()));
        let le = last_err.clone();
        let _ = std::thread::Builder::new().name("pilot-srt-log".into()).spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                // Never show the passphrase.
                let line = line.split("passphrase=").next().unwrap_or("").to_string();
                *le.lock() = line.chars().take(200).collect();
            }
        });
        let done = Arc::new(AtomicBool::new(false));
        let d = done.clone();
        let tx = self.tx.clone();
        let rx = self.rx.clone();
        let last_audio = self.last_audio.clone();
        let reader = std::thread::Builder::new().name("pilot-srt-pcm".into()).spawn(move || {
            // 100 ms of stereo f32 per chunk.
            let mut buf = vec![0u8; 4800 * 8];
            let mut carry: Vec<u8> = Vec::new();
            loop {
                match stdout.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        carry.extend_from_slice(&buf[..n]);
                        if carry.len() < 4800 * 8 {
                            continue;
                        }
                        let whole = carry.len() / 8 * 8;
                        let data: Vec<f32> = carry[..whole].chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
                        carry.drain(..whole);
                        last_audio.store(now_ms(), Ordering::Relaxed);
                        let mut chunk = Chunk::Audio { rate: 48_000, data };
                        // Keep only the newest audio when nobody reads.
                        loop {
                            match tx.try_send(chunk) {
                                Ok(()) => break,
                                Err(crossbeam_channel::TrySendError::Full(c)) => {
                                    let _ = rx.try_recv();
                                    chunk = c;
                                }
                                Err(_) => return,
                            }
                        }
                    }
                }
            }
            d.store(true, Ordering::SeqCst);
        })?;
        let mut was_connected = false;
        loop {
            std::thread::sleep(Duration::from_millis(200));
            let alive = now_ms().saturating_sub(self.last_audio.load(Ordering::Relaxed)) < ALIVE_MS;
            if alive != was_connected {
                was_connected = alive;
                self.status.lock().connected = alive;
                if alive {
                    tracing::info!("srt caller connected");
                    self.status.lock().error.clear();
                }
            }
            if *self.cfg.lock() != *cfg {
                let _ = child.kill();
                let _ = child.wait();
                let _ = reader.join();
                return Ok(String::new());
            }
            if done.load(Ordering::SeqCst) {
                let _ = child.kill();
                let status = child.wait()?;
                let _ = reader.join();
                std::thread::sleep(Duration::from_millis(100));
                let msg = last_err.lock().clone();
                if was_connected {
                    tracing::info!("srt caller left");
                    return Ok(String::new());
                }
                if !status.success() {
                    anyhow::bail!(if msg.is_empty() { format!("ffmpeg stopped ({status})") } else { msg });
                }
                return Ok(msg);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn url_and_checks() {
        let mut c = SrtConfig::default();
        assert_eq!(srt_url(&c), "srt://0.0.0.0:9000?mode=listener&transtype=live&latency=500000");
        c.passphrase = "kort".into();
        assert!(config_error(&c).is_some());
        c.passphrase = "lang-genoeg-wachtwoord".into();
        assert!(config_error(&c).is_none());
        assert!(srt_url(&c).ends_with("&pbkeylen=16&passphrase=lang-genoeg-wachtwoord"));
    }
}
