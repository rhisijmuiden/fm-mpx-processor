//! MPX over IP: the 192 kHz composite as uncompressed PCM in RTP (AES67 style).
//!
//! * Payload L24 (or L16), big-endian, 1 channel, 192 kHz. Packet time 125 µs … 2 ms.
//! * Multicast (e.g. 239.69.x.x) or unicast to a single receiver.
//! * Optional SAP announcements (239.255.255.255:9875) so AES67/RAVENNA/Dante receivers,
//!   ffmpeg or VLC can find the stream; the SDP is also served at `/api/outputs/aes67.sdp`.
//! * The engine is the media clock: packets go out as soon as the engine has produced
//!   them, smoothed to one per packet time, so the stream never drifts against the MPX.
//!   RTP timestamps start from the system clock (`a=mediaclk:direct=0`); with a PTP-
//!   disciplined system clock (ptp4l + phc2sys) receivers can align to it.
//!
//! No PTP grandmaster is implemented, so receivers that insist on a PTP-locked sender
//! (strict AES67 mode) should be run in their "free-running / asynchronous" mode.

use super::SharedStatus;
use crate::config::Aes67Output;
use crate::dsp::mpx::MPX_RATE;
use std::net::{Ipv4Addr, SocketAddrV4, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const SAP_ADDR: Ipv4Addr = Ipv4Addr::new(239, 255, 255, 255);
pub const SAP_PORT: u16 = 9875;
const SAP_INTERVAL: Duration = Duration::from_secs(30);
const RTP_HEADER: usize = 12;

pub fn samples_per_packet(cfg: &Aes67Output) -> usize {
    (MPX_RATE as usize * cfg.ptime_us as usize) / 1_000_000
}

fn bytes_per_sample(cfg: &Aes67Output) -> usize {
    if cfg.bits == 16 { 2 } else { 3 }
}

/// Bitrate on the wire in bit/s, including RTP/UDP/IPv4/Ethernet headers.
pub fn wire_bitrate(cfg: &Aes67Output) -> f64 {
    let spp = samples_per_packet(cfg).max(1) as f64;
    let pps = MPX_RATE / spp;
    let bytes = spp * bytes_per_sample(cfg) as f64 + (RTP_HEADER + 8 + 20 + 18) as f64;
    pps * bytes * 8.0
}

fn dest(cfg: &Aes67Output) -> SocketAddrV4 {
    SocketAddrV4::new(cfg.dest.parse().unwrap_or(Ipv4Addr::new(239, 69, 192, 1)), cfg.port)
}

/// The local address packets leave from: the configured interface, otherwise the
/// address the routing table picks for the destination.
pub fn source_ip(cfg: &Aes67Output) -> Ipv4Addr {
    if let Ok(ip) = cfg.interface_ip.parse::<Ipv4Addr>() {
        return ip;
    }
    UdpSocket::bind("0.0.0.0:0")
        .and_then(|s| {
            s.connect(dest(cfg))?;
            s.local_addr()
        })
        .ok()
        .and_then(|a| match a.ip() {
            std::net::IpAddr::V4(v4) if !v4.is_unspecified() => Some(v4),
            _ => None,
        })
        .unwrap_or(Ipv4Addr::LOCALHOST)
}

fn fnv1a(data: &[u8]) -> u64 {
    data.iter().fold(0xcbf2_9ce4_8422_2325u64, |h, &b| (h ^ b as u64).wrapping_mul(0x0100_0000_01b3))
}

/// Session description (RFC 4566 / AES67 §8) for this output.
pub fn sdp(cfg: &Aes67Output) -> String {
    let d = dest(cfg);
    let src = source_ip(cfg);
    let enc = if cfg.bits == 16 { "L16" } else { "L24" };
    let ptime = cfg.ptime_us as f64 / 1000.0;
    let ptime = if ptime.fract() == 0.0 { format!("{}", ptime as u32) } else { format!("{ptime}") };
    let conn = if d.ip().is_multicast() { format!("{}/{}", d.ip(), cfg.ttl) } else { d.ip().to_string() };
    let media = format!(
        "m=audio {port} RTP/AVP {pt}\r\n\
         i=FM composite (MPX) 192 kHz\r\n\
         c=IN IP4 {conn}\r\n\
         a=rtpmap:{pt} {enc}/192000/1\r\n\
         a=ptime:{ptime}\r\n\
         a=recvonly\r\n\
         a=ts-refclk:local\r\n\
         a=mediaclk:direct=0\r\n",
        port = d.port(),
        pt = cfg.payload_type,
    );
    let sess_id = fnv1a(format!("pilot-mpx {}:{}", d.ip(), d.port()).as_bytes()) % 1_000_000_000;
    let version = fnv1a(media.as_bytes()) % 1_000_000_000;
    format!(
        "v=0\r\no=- {sess_id} {version} IN IP4 {src}\r\ns={name}\r\nc=IN IP4 {conn}\r\nt=0 0\r\n{media}",
        name = cfg.session_name,
    )
}

/// SAP packet (RFC 2974) announcing (or, with `delete`, withdrawing) the session.
pub fn sap_packet(cfg: &Aes67Output, sdp: &str, delete: bool) -> Vec<u8> {
    let src = source_ip(cfg);
    let hash = (fnv1a(sdp.as_bytes()) & 0xffff) as u16;
    let mut p = Vec::with_capacity(24 + sdp.len());
    p.push(if delete { 0x24 } else { 0x20 }); // V=1, IPv4, announce/delete
    p.push(0); // no authentication
    p.extend_from_slice(&hash.to_be_bytes());
    p.extend_from_slice(&src.octets());
    p.extend_from_slice(b"application/sdp\0");
    p.extend_from_slice(sdp.as_bytes());
    p
}

/// Fill an RTP packet: header plus big-endian PCM, clipped to ±1.0.
pub fn build_packet(buf: &mut Vec<u8>, pt: u8, seq: u16, ts: u32, ssrc: u32, samples: &[f32], bits: u8) {
    buf.clear();
    buf.push(0x80); // V=2
    buf.push(pt & 0x7f);
    buf.extend_from_slice(&seq.to_be_bytes());
    buf.extend_from_slice(&ts.to_be_bytes());
    buf.extend_from_slice(&ssrc.to_be_bytes());
    for &x in samples {
        let x = if x.is_finite() { x.clamp(-1.0, 1.0) } else { 0.0 };
        if bits == 16 {
            buf.extend_from_slice(&((x * 32_767.0).round() as i16).to_be_bytes());
        } else {
            let v = (x * 8_388_607.0).round() as i32;
            buf.extend_from_slice(&v.to_be_bytes()[1..]);
        }
    }
}

fn open_socket(cfg: &Aes67Output) -> std::io::Result<UdpSocket> {
    let bind_ip: Ipv4Addr = cfg.interface_ip.parse().unwrap_or(Ipv4Addr::UNSPECIFIED);
    let s = UdpSocket::bind(SocketAddrV4::new(bind_ip, 0))?;
    s.set_multicast_ttl_v4(cfg.ttl)?;
    s.set_ttl(cfg.ttl.max(1))?;
    s.set_multicast_loop_v4(true)?;
    use std::os::fd::AsRawFd;
    let fd = s.as_raw_fd();
    // DSCP (AES67 recommends EF = 46 for media).
    let tos: libc::c_int = (cfg.dscp as libc::c_int) << 2;
    unsafe {
        libc::setsockopt(fd, libc::IPPROTO_IP, libc::IP_TOS, &tos as *const _ as *const libc::c_void, std::mem::size_of::<libc::c_int>() as libc::socklen_t);
    }
    if !bind_ip.is_unspecified() {
        let addr = libc::in_addr { s_addr: u32::from_ne_bytes(bind_ip.octets()) };
        let r = unsafe {
            libc::setsockopt(fd, libc::IPPROTO_IP, libc::IP_MULTICAST_IF, &addr as *const _ as *const libc::c_void, std::mem::size_of::<libc::in_addr>() as libc::socklen_t)
        };
        if r != 0 {
            return Err(std::io::Error::last_os_error());
        }
    }
    Ok(s)
}

pub fn spawn(cfg: Aes67Output, mut consumer: rtrb::Consumer<f32>, st: SharedStatus, stop: Arc<AtomicBool>) {
    let _ = std::thread::Builder::new().name("pilot-aes67".into()).spawn(move || {
        let spp = samples_per_packet(&cfg).max(1);
        let ptime = Duration::from_micros(cfg.ptime_us as u64);
        let d = dest(&cfg);
        let session = sdp(&cfg);
        {
            let mut s = st.lock();
            s.sample_rate = MPX_RATE as u32;
            s.format = format!("RTP L{} · {} ms", cfg.bits, cfg.ptime_us as f64 / 1000.0);
            s.detail = format!(
                "≈ {:.1} Mbit/s{}",
                wire_bitrate(&cfg) / 1e6,
                if cfg.sap { " · SAP" } else { "" }
            );
        }
        while !stop.load(Ordering::SeqCst) {
            let sock = match open_socket(&cfg) {
                Ok(s) => s,
                Err(e) => {
                    let mut s = st.lock();
                    s.running = false;
                    s.error = format!("socket: {e}");
                    drop(s);
                    std::thread::sleep(Duration::from_secs(5));
                    continue;
                }
            };
            let seed = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
            let ssrc = (fnv1a(&seed.as_nanos().to_le_bytes()) & 0xffff_ffff) as u32;
            let mut seq: u16 = (seed.subsec_nanos() & 0xffff) as u16;
            // RTP time = samples since the epoch at 192 kHz (mediaclk:direct=0).
            let mut ts: u32 = ((seed.as_nanos() * MPX_RATE as u128 / 1_000_000_000) & 0xffff_ffff) as u32;
            let mut samples = vec![0.0f32; spp];
            let mut pkt = Vec::with_capacity(RTP_HEADER + spp * 3);
            let mut last_send = Instant::now() - ptime;
            let mut next_sap = Instant::now();
            let mut failed = false;
            {
                let mut s = st.lock();
                s.running = true;
                s.error.clear();
            }
            while !stop.load(Ordering::SeqCst) {
                if cfg.sap && Instant::now() >= next_sap {
                    let _ = sock.send_to(&sap_packet(&cfg, &session, false), SocketAddrV4::new(SAP_ADDR, SAP_PORT));
                    next_sap = Instant::now() + SAP_INTERVAL;
                }
                let backlog = consumer.slots() / spp;
                if backlog == 0 {
                    std::thread::sleep(ptime / 4);
                    continue;
                }
                // Spread the engine's 5 ms blocks over time; catch up faster when behind.
                let gap = match backlog {
                    0..=2 => ptime.mul_f32(0.9),
                    3..=8 => ptime / 2,
                    _ => Duration::ZERO,
                };
                let since = last_send.elapsed();
                if since < gap {
                    std::thread::sleep((gap - since).min(Duration::from_millis(2)));
                    continue;
                }
                if let Ok(chunk) = consumer.read_chunk(spp) {
                    let (a, b) = chunk.as_slices();
                    samples[..a.len()].copy_from_slice(a);
                    samples[a.len()..a.len() + b.len()].copy_from_slice(b);
                    chunk.commit_all();
                }
                build_packet(&mut pkt, cfg.payload_type, seq, ts, ssrc, &samples, cfg.bits);
                seq = seq.wrapping_add(1);
                ts = ts.wrapping_add(spp as u32);
                last_send = Instant::now();
                if let Err(e) = sock.send_to(&pkt, d) {
                    let mut s = st.lock();
                    s.underruns += 1;
                    if !failed {
                        s.error = format!("send: {e}");
                        failed = true;
                    }
                } else if failed {
                    st.lock().error.clear();
                    failed = false;
                }
            }
            if cfg.sap {
                let _ = sock.send_to(&sap_packet(&cfg, &session, true), SocketAddrV4::new(SAP_ADDR, SAP_PORT));
            }
            st.lock().running = false;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg() -> Aes67Output {
        Aes67Output { interface_ip: "10.0.0.5".into(), ..Default::default() }
    }

    #[test]
    fn packet_layout_l24() {
        let mut p = Vec::new();
        build_packet(&mut p, 98, 0x1234, 0xdeadbeef, 0x01020304, &[1.0, -1.0, 0.0, 2.0], 24);
        assert_eq!(p.len(), 12 + 4 * 3);
        assert_eq!(&p[..12], &[0x80, 98, 0x12, 0x34, 0xde, 0xad, 0xbe, 0xef, 1, 2, 3, 4]);
        assert_eq!(&p[12..15], &[0x7f, 0xff, 0xff]);
        assert_eq!(&p[15..18], &[0x80, 0x00, 0x01]);
        assert_eq!(&p[18..21], &[0, 0, 0]);
        assert_eq!(&p[21..24], &[0x7f, 0xff, 0xff], "clipped");
    }

    #[test]
    fn packet_layout_l16() {
        let mut p = Vec::new();
        build_packet(&mut p, 97, 0, 0, 0, &[0.5], 16);
        assert_eq!(p.len(), 14);
        assert_eq!(i16::from_be_bytes([p[12], p[13]]), 16_384);
    }

    #[test]
    fn packet_sizes_fit_mtu() {
        for ptime in [125, 250, 1000, 2000] {
            let c = Aes67Output { ptime_us: ptime, ..cfg() };
            assert!(RTP_HEADER + samples_per_packet(&c) * 3 <= 1460, "{ptime}");
        }
        assert_eq!(samples_per_packet(&cfg()), 192);
    }

    #[test]
    fn sdp_describes_stream() {
        let s = sdp(&cfg());
        assert!(s.contains("o=- "));
        assert!(s.contains("IN IP4 10.0.0.5\r\n"));
        assert!(s.contains("c=IN IP4 239.69.192.1/16\r\n"));
        assert!(s.contains("m=audio 5004 RTP/AVP 98\r\n"));
        assert!(s.contains("a=rtpmap:98 L24/192000/1\r\n"));
        assert!(s.contains("a=ptime:1\r\n"));
        let c = Aes67Output { ptime_us: 250, bits: 16, ..cfg() };
        let s = sdp(&c);
        assert!(s.contains("a=ptime:0.25\r\n") && s.contains("L16/192000/1"));
    }

    #[test]
    fn sap_header() {
        let c = cfg();
        let s = sdp(&c);
        let p = sap_packet(&c, &s, false);
        assert_eq!(p[0], 0x20);
        assert_eq!(&p[4..8], &[10, 0, 0, 5]);
        assert_eq!(&p[8..24], b"application/sdp\0");
        assert!(p.ends_with(s.as_bytes()));
        assert_eq!(sap_packet(&c, &s, true)[0], 0x24);
    }

    #[test]
    fn sanitize_keeps_sdp_safe() {
        let mut c = crate::config::Config::default();
        let a = &mut c.outputs.aes67;
        a.session_name = "evil\r\na=inject".into();
        a.dest = "nope".into();
        a.port = 5005;
        a.ptime_us = 4000;
        a.bits = 32;
        a.payload_type = 3;
        c.sanitize();
        let a = &c.outputs.aes67;
        assert_eq!(a.session_name, "evila=inject");
        assert_eq!(a.dest, "239.69.192.1");
        assert_eq!(a.port, 5004);
        assert_eq!((a.ptime_us, a.bits, a.payload_type), (1000, 24, 96));
    }

    #[test]
    fn bitrate_estimate() {
        let mbit = wire_bitrate(&cfg()) / 1e6;
        assert!((5.0..5.5).contains(&mbit), "{mbit}");
    }

    #[test]
    fn sends_rtp_over_loopback() {
        let rx = UdpSocket::bind("127.0.0.1:0").unwrap();
        rx.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        let port = rx.local_addr().unwrap().port();
        let c = Aes67Output { enabled: true, dest: "127.0.0.1".into(), port, sap: false, interface_ip: String::new(), ..Default::default() };
        let (mut p, cons) = rtrb::RingBuffer::<f32>::new(192 * 20);
        for _ in 0..192 * 4 {
            p.push(0.25).unwrap();
        }
        let st = super::super::status("aes67", true, "x");
        let stop = Arc::new(AtomicBool::new(false));
        spawn(c, cons, st.clone(), stop.clone());
        let mut buf = [0u8; 2048];
        let mut seqs = Vec::new();
        for _ in 0..4 {
            let n = rx.recv(&mut buf).unwrap();
            assert_eq!(n, 12 + 192 * 3);
            assert_eq!(buf[1], 98);
            seqs.push(u16::from_be_bytes([buf[2], buf[3]]));
            let v = i32::from_be_bytes([0, buf[12], buf[13], buf[14]]);
            assert_eq!(v, (0.25f32 * 8_388_607.0).round() as i32);
        }
        stop.store(true, Ordering::SeqCst);
        for w in seqs.windows(2) {
            assert_eq!(w[1], w[0].wrapping_add(1));
        }
        assert!(st.lock().error.is_empty());
    }
}
