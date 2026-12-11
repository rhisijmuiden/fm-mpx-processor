//! Direct push input: PILOT behaves as a small Icecast server with one mount point,
//! so a playout system (mAirList, RadioDJ, BUTT, Liquidsoap, ffmpeg, …) can send its
//! stream straight to PILOT instead of via a public streaming server.
//!
//! Supported: `SOURCE` (Icecast 1/2 legacy) and `PUT` (Icecast 2.4+, with
//! `Expect: 100-continue`), HTTP Basic auth, and title updates via
//! `/admin/metadata?mode=updinfo` (Icecast) or `/admin.cgi?mode=updinfo` (Shoutcast style).
//! Any codec ffmpeg reads works: MP3, AAC, Ogg Vorbis/Opus/FLAC, raw FLAC.

use super::icy::StreamMeta;
use super::Chunk;
use crate::config::PushConfig;
use crossbeam_channel::Sender;
use parking_lot::Mutex;
use serde::Serialize;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const MAX_HEADER: usize = 8 * 1024;
const MAX_HANDSHAKES: usize = 8;
/// A session that delivered nothing for this long may be taken over by a new one.
const STALE_MS: u64 = 5_000;

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct PushStatus {
    /// The receiver is bound and waiting for (or receiving) a source.
    pub listening: bool,
    /// "host:port/mount" the encoder should send to (port and mount only when bound to 0.0.0.0).
    pub endpoint: String,
    /// Address of the connected encoder, empty when none.
    pub client: String,
    /// Encoder software as reported in its User-Agent.
    pub agent: String,
    pub error: String,
}

/// An authenticated source connection waiting to be picked up by the input thread.
struct PushConn {
    stream: TcpStream,
    leftover: Vec<u8>,
    codec: String,
    station: String,
    peer: SocketAddr,
}

pub struct PushInfo {
    pub codec: String,
    pub station: String,
    pub peer: SocketAddr,
}

struct Active {
    gen: u64,
    kill: Arc<AtomicBool>,
    closed: Arc<AtomicBool>,
    last_rx: Arc<AtomicU64>,
    meta: Option<(Sender<Chunk>, String)>,
}

pub struct PushServer {
    cfg: Mutex<PushConfig>,
    slot: Mutex<Option<PushConn>>,
    active: Mutex<Option<Active>>,
    pub status: Mutex<PushStatus>,
    gen: AtomicU64,
    handshakes: AtomicUsize,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

impl PushServer {
    pub fn start(cfg: PushConfig) -> Arc<Self> {
        let srv = Arc::new(Self {
            cfg: Mutex::new(cfg),
            slot: Mutex::new(None),
            active: Mutex::new(None),
            status: Mutex::new(PushStatus::default()),
            gen: AtomicU64::new(0),
            handshakes: AtomicUsize::new(0),
        });
        let s = srv.clone();
        std::thread::Builder::new()
            .name("pilot-push".into())
            .spawn(move || s.listen_loop())
            .expect("spawn push listener");
        srv
    }

    pub fn set_config(&self, cfg: &PushConfig) {
        let mut c = self.cfg.lock();
        if *c != *cfg {
            *c = cfg.clone();
        }
    }

    fn enabled(&self) -> bool {
        let c = self.cfg.lock();
        c.enabled && !c.password.is_empty()
    }

    /// A source is connected and waiting to be used.
    pub fn pending(&self) -> bool {
        self.enabled() && self.slot.lock().is_some()
    }

    /// Take the waiting source; the returned reader ends when the session is replaced or ended.
    pub fn take(&self) -> Option<(PushInfo, PushReader)> {
        let PushConn { stream, leftover, codec, station, peer } = self.slot.lock().take()?;
        let kill = Arc::new(AtomicBool::new(false));
        let closed = Arc::new(AtomicBool::new(false));
        let last_rx = Arc::new(AtomicU64::new(now_ms()));
        let gen = self.gen.fetch_add(1, Ordering::SeqCst) + 1;
        let active = Active { gen, kill: kill.clone(), closed: closed.clone(), last_rx: last_rx.clone(), meta: None };
        if let Some(old) = self.active.lock().replace(active) {
            old.kill.store(true, Ordering::SeqCst);
        }
        let reader = PushReader { stream, leftover, pos: 0, kill, closed, last_rx, gen };
        Some((PushInfo { codec, station, peer }, reader))
    }

    /// Route title updates for session `gen` into its pipeline.
    pub(crate) fn attach_meta(&self, gen: u64, tx: Sender<Chunk>, station: String) {
        if let Some(a) = self.active.lock().as_mut() {
            if a.gen == gen {
                a.meta = Some((tx, station));
            }
        }
    }

    /// The encoder of session `gen` disconnected (or the session was replaced).
    pub fn closed(&self, gen: u64) -> bool {
        match self.active.lock().as_ref() {
            Some(a) if a.gen == gen => a.closed.load(Ordering::SeqCst),
            _ => true,
        }
    }

    /// The pipeline of session `gen` stopped.
    pub fn end(&self, gen: u64) {
        let mut a = self.active.lock();
        if a.as_ref().map(|x| x.gen == gen).unwrap_or(false) {
            if let Some(x) = a.take() {
                x.kill.store(true, Ordering::SeqCst);
            }
            self.status.lock().client.clear();
        }
    }

    fn listen_loop(self: Arc<Self>) {
        let mut bound: Option<(TcpListener, String, u16)> = None;
        let mut retry_at = Instant::now();
        loop {
            let cfg = self.cfg.lock().clone();
            let want = cfg.enabled && !cfg.password.is_empty();
            if !want {
                if bound.take().is_some() {
                    tracing::info!("push receiver stopped");
                }
                // Drop anything still connected.
                self.slot.lock().take();
                if let Some(a) = self.active.lock().take() {
                    a.kill.store(true, Ordering::SeqCst);
                }
                let mut s = self.status.lock();
                *s = PushStatus {
                    error: if cfg.enabled { "no password set".into() } else { String::new() },
                    ..Default::default()
                };
                drop(s);
                std::thread::sleep(Duration::from_millis(300));
                continue;
            }
            let same = bound.as_ref().map(|(_, b, p)| *b == cfg.bind && *p == cfg.port).unwrap_or(false);
            if !same {
                bound = None;
                if Instant::now() < retry_at {
                    std::thread::sleep(Duration::from_millis(200));
                    continue;
                }
                let addr = format!("{}:{}", cfg.bind, cfg.port);
                match TcpListener::bind(&addr).and_then(|l| l.set_nonblocking(true).map(|_| l)) {
                    Ok(l) => {
                        tracing::info!(%addr, mount = %cfg.mount, "push receiver listening");
                        bound = Some((l, cfg.bind.clone(), cfg.port));
                        let mut s = self.status.lock();
                        s.listening = true;
                        s.error.clear();
                    }
                    Err(e) => {
                        tracing::warn!(%addr, error = %e, "push receiver cannot listen");
                        let mut s = self.status.lock();
                        s.listening = false;
                        s.error = format!("cannot listen on {addr}: {e}");
                        retry_at = Instant::now() + Duration::from_secs(5);
                        continue;
                    }
                }
            }
            self.status.lock().endpoint = format!(":{}{}", cfg.port, cfg.mount);
            let (l, _, _) = bound.as_ref().unwrap();
            match l.accept() {
                Ok((stream, peer)) => {
                    if self.handshakes.load(Ordering::SeqCst) >= MAX_HANDSHAKES {
                        continue;
                    }
                    self.handshakes.fetch_add(1, Ordering::SeqCst);
                    let me = self.clone();
                    let _ = std::thread::Builder::new().name("pilot-push-conn".into()).spawn(move || {
                        if let Err(e) = me.handle(stream, peer) {
                            tracing::debug!(%peer, error = %e, "push request");
                        }
                        me.handshakes.fetch_sub(1, Ordering::SeqCst);
                    });
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(100)),
                Err(e) => {
                    tracing::warn!(error = %e, "push accept");
                    std::thread::sleep(Duration::from_millis(200));
                }
            }
        }
    }

    fn handle(&self, mut stream: TcpStream, peer: SocketAddr) -> anyhow::Result<()> {
        stream.set_nonblocking(false)?;
        stream.set_read_timeout(Some(Duration::from_secs(5)))?;
        stream.set_write_timeout(Some(Duration::from_secs(5)))?;
        let _ = stream.set_nodelay(true);
        let (head, leftover) = read_head(&mut stream)?;
        let req = parse_request(&head).ok_or_else(|| anyhow::anyhow!("bad request"))?;
        let cfg = self.cfg.lock().clone();
        let (path, query) = req.target.split_once('?').unwrap_or((req.target.as_str(), ""));

        // Title updates.
        if req.method == "GET" && (path == "/admin/metadata" || path == "/admin/metadata.xsl" || path == "/admin.cgi") {
            let q = parse_query(query);
            let get = |k: &str| q.iter().find(|(a, _)| a == k).map(|(_, v)| v.clone());
            let ok_auth = check_basic(req.header("authorization"), &cfg) || get("pass").map(|p| ct_eq(p.as_bytes(), cfg.password.as_bytes())).unwrap_or(false);
            if !ok_auth {
                std::thread::sleep(Duration::from_secs(1));
                tracing::warn!(%peer, "push metadata: wrong password");
                return respond(&mut stream, "401 Authentication Required", "WWW-Authenticate: Basic realm=\"PILOT\"\r\n", "");
            }
            let mount_ok = path == "/admin.cgi" || get("mount").map(|m| m == cfg.mount).unwrap_or(true);
            if get("mode").as_deref() != Some("updinfo") || !mount_ok {
                return respond(&mut stream, "400 Bad Request", "", "");
            }
            let mut song = get("song").unwrap_or_default();
            if song.is_empty() {
                let (a, t) = (get("artist").unwrap_or_default(), get("title").unwrap_or_default());
                song = if a.is_empty() { t } else if t.is_empty() { a } else { format!("{a} - {t}") };
            }
            let song: String = song.chars().filter(|c| !c.is_control()).take(256).collect();
            if let Some(a) = self.active.lock().as_ref() {
                if let Some((tx, station)) = &a.meta {
                    let _ = tx.try_send(Chunk::Meta(StreamMeta { station: station.clone(), title: song }));
                }
            }
            return respond(
                &mut stream,
                "200 OK",
                "Content-Type: text/xml\r\n",
                "<?xml version=\"1.0\"?>\n<iceresponse><message>Metadata update successful</message><return>1</return></iceresponse>\n",
            );
        }

        if req.method != "SOURCE" && req.method != "PUT" {
            return respond(&mut stream, "405 Method Not Allowed", "", "");
        }
        if !check_basic(req.header("authorization"), &cfg) {
            std::thread::sleep(Duration::from_secs(1));
            tracing::warn!(%peer, "push source: wrong user or password");
            return respond(&mut stream, "401 Authentication Required", "WWW-Authenticate: Basic realm=\"PILOT\"\r\n", "");
        }
        if path != cfg.mount {
            return respond(&mut stream, "404 Mountpoint Not Found", "", "");
        }
        if req.header("transfer-encoding").map(|v| v.eq_ignore_ascii_case("chunked")).unwrap_or(false) {
            return respond(&mut stream, "501 Not Implemented", "", "chunked transfer is not supported\n");
        }
        // Mount in use by a live session?
        if let Some(a) = self.active.lock().as_ref() {
            if !a.closed.load(Ordering::SeqCst) && now_ms().saturating_sub(a.last_rx.load(Ordering::Relaxed)) < STALE_MS {
                tracing::warn!(%peer, "push source refused: mount point in use");
                return respond(&mut stream, "403 Mountpoint in use", "", "");
            }
        }
        let ct = req.header("content-type").unwrap_or("").to_ascii_lowercase();
        let codec = codec_from(&ct);
        let station = req.header("ice-name").or_else(|| req.header("icy-name")).unwrap_or("").chars().take(64).collect::<String>();
        if req.header("expect").map(|v| v.eq_ignore_ascii_case("100-continue")).unwrap_or(false) {
            stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n")?;
        } else {
            stream.write_all(b"HTTP/1.0 200 OK\r\n\r\n")?;
        }
        stream.flush()?;
        stream.set_read_timeout(Some(Duration::from_secs(10)))?;
        tracing::info!(%peer, codec, station = %station, "push source connected");
        {
            let mut s = self.status.lock();
            s.client = peer.ip().to_string();
            s.agent = req.header("user-agent").unwrap_or("").chars().take(80).collect();
        }
        // A newer waiting connection replaces an older one that was never picked up.
        *self.slot.lock() = Some(PushConn { stream, leftover, codec: codec.into(), station, peer });
        Ok(())
    }
}

/// Reads audio from a push session. Ends when the encoder disconnects, stays silent
/// on the socket for 10 s, or the session is replaced.
pub struct PushReader {
    stream: TcpStream,
    leftover: Vec<u8>,
    pos: usize,
    kill: Arc<AtomicBool>,
    closed: Arc<AtomicBool>,
    last_rx: Arc<AtomicU64>,
    pub gen: u64,
}

impl Read for PushReader {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.kill.load(Ordering::SeqCst) {
            return Ok(0);
        }
        if self.pos < self.leftover.len() {
            let n = buf.len().min(self.leftover.len() - self.pos);
            buf[..n].copy_from_slice(&self.leftover[self.pos..self.pos + n]);
            self.pos += n;
            return Ok(n);
        }
        match self.stream.read(buf) {
            Ok(0) => {
                self.closed.store(true, Ordering::SeqCst);
                Ok(0)
            }
            Ok(n) => {
                self.last_rx.store(now_ms(), Ordering::Relaxed);
                Ok(n)
            }
            Err(e) => {
                self.closed.store(true, Ordering::SeqCst);
                Err(e)
            }
        }
    }
}

impl Drop for PushReader {
    fn drop(&mut self) {
        let _ = self.stream.shutdown(std::net::Shutdown::Both);
    }
}

fn codec_from(ct: &str) -> &'static str {
    if ct.contains("mpeg") || ct.contains("mp3") {
        "mp3"
    } else if ct.contains("aac") || ct.contains("mp4") {
        "aac"
    } else if ct.contains("flac") {
        "flac"
    } else if ct.contains("opus") {
        "opus"
    } else if ct.contains("ogg") {
        "ogg"
    } else {
        "unknown"
    }
}

fn respond(stream: &mut TcpStream, status: &str, extra: &str, body: &str) -> anyhow::Result<()> {
    let msg = format!(
        "HTTP/1.0 {status}\r\nServer: PILOT\r\n{extra}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(msg.as_bytes())?;
    Ok(())
}

/// Read up to the blank line; returns the header text and any bytes after it.
fn read_head(stream: &mut TcpStream) -> anyhow::Result<(String, Vec<u8>)> {
    let mut buf = Vec::with_capacity(1024);
    let mut tmp = [0u8; 1024];
    loop {
        let n = stream.read(&mut tmp)?;
        if n == 0 {
            anyhow::bail!("closed during header");
        }
        buf.extend_from_slice(&tmp[..n]);
        if let Some((i, skip)) = find_end(&buf) {
            let head = String::from_utf8_lossy(&buf[..i]).into_owned();
            return Ok((head, buf[i + skip..].to_vec()));
        }
        if buf.len() > MAX_HEADER {
            anyhow::bail!("header too large");
        }
    }
}

/// Where the header ends: (start of the terminator, terminator length).
fn find_end(buf: &[u8]) -> Option<(usize, usize)> {
    let crlf = buf.windows(4).position(|w| w == b"\r\n\r\n").map(|i| (i, 4));
    let lf = buf.windows(2).position(|w| w == b"\n\n").map(|i| (i, 2));
    match (crlf, lf) {
        (Some(a), Some(b)) => Some(if a.0 <= b.0 { a } else { b }),
        (a, b) => a.or(b),
    }
}

struct Request {
    method: String,
    target: String,
    headers: Vec<(String, String)>,
}

impl Request {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
}

fn parse_request(head: &str) -> Option<Request> {
    let mut lines = head.lines();
    let first = lines.next()?;
    let mut parts = first.split_whitespace();
    let method = parts.next()?.to_ascii_uppercase();
    let target = parts.next()?.to_string();
    let headers = lines
        .filter_map(|l| l.split_once(':'))
        .map(|(k, v)| (k.trim().to_string(), v.trim().to_string()))
        .collect();
    Some(Request { method, target, headers })
}

fn check_basic(value: Option<&str>, cfg: &PushConfig) -> bool {
    let Some(v) = value else { return false };
    let Some(b64) = v.strip_prefix("Basic ").or_else(|| v.strip_prefix("basic ")) else { return false };
    let Some(raw) = b64_decode(b64.trim()) else { return false };
    let Ok(s) = String::from_utf8(raw) else { return false };
    let Some((user, pass)) = s.split_once(':') else { return false };
    // Some encoders always send "source"; accept the configured user as well.
    let user_ok = user == cfg.user || user == "source";
    user_ok && ct_eq(pass.as_bytes(), cfg.password.as_bytes()) && !cfg.password.is_empty()
}

fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn b64_decode(s: &str) -> Option<Vec<u8>> {
    fn val(c: u8) -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        } as u32)
    }
    let bytes: Vec<u8> = s.bytes().filter(|&c| c != b'=').collect();
    let mut out = Vec::with_capacity(bytes.len() * 3 / 4);
    for chunk in bytes.chunks(4) {
        let mut acc = 0u32;
        for (i, &c) in chunk.iter().enumerate() {
            acc |= val(c)? << (18 - 6 * i);
        }
        let n = match chunk.len() {
            4 => 3,
            3 => 2,
            2 => 1,
            _ => return None,
        };
        for i in 0..n {
            out.push((acc >> (16 - 8 * i)) as u8);
        }
    }
    Some(out)
}

/// Decode `a=b&c=d` with %XX and '+'. Bytes that are not UTF-8 are read as Latin-1
/// (older playout software sends titles that way).
fn parse_query(q: &str) -> Vec<(String, String)> {
    q.split('&')
        .filter(|p| !p.is_empty())
        .map(|p| {
            let (k, v) = p.split_once('=').unwrap_or((p, ""));
            (url_decode(k), url_decode(v))
        })
        .collect()
}

fn url_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < b.len() => {
                let hex = |c: u8| (c as char).to_digit(16);
                match (hex(b[i + 1]), hex(b[i + 2])) {
                    (Some(h), Some(l)) => {
                        out.push((h * 16 + l) as u8);
                        i += 2;
                    }
                    _ => out.push(b'%'),
                }
            }
            c => out.push(c),
        }
        i += 1;
    }
    match String::from_utf8(out) {
        Ok(s) => s,
        Err(e) => e.into_bytes().iter().map(|&c| c as char).collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64() {
        assert_eq!(b64_decode("c291cmNlOmdlaGVpbQ==").unwrap(), b"source:geheim");
        assert_eq!(b64_decode("YQ").unwrap(), b"a");
        assert!(b64_decode("!!!!").is_none());
    }

    #[test]
    fn query() {
        let q = parse_query("mode=updinfo&mount=%2Flive&song=Artist+-+Caf%C3%A9");
        assert_eq!(q[1].1, "/live");
        assert_eq!(q[2].1, "Artist - Café");
        // Latin-1 fallback
        assert_eq!(url_decode("Caf%E9"), "Café");
        assert_eq!(url_decode("100%"), "100%");
    }

    #[test]
    fn request() {
        let r = parse_request("PUT /live HTTP/1.1\r\nAuthorization: Basic eA==\r\nContent-Type: audio/ogg").unwrap();
        assert_eq!(r.method, "PUT");
        assert_eq!(r.target, "/live");
        assert_eq!(r.header("content-type"), Some("audio/ogg"));
    }

    #[test]
    fn auth() {
        let cfg = PushConfig { password: "geheim".into(), ..Default::default() };
        assert!(check_basic(Some("Basic c291cmNlOmdlaGVpbQ=="), &cfg));
        assert!(!check_basic(Some("Basic c291cmNlOmZvdXQ="), &cfg));
        assert!(!check_basic(None, &cfg));
    }
}
