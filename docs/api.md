# PILOT engine API (v0.3)

Base URL: `http://<host>:8080`. All bodies are JSON. User-facing strings (stage names,
errors, notices) follow `Accept-Language` or `?lang=en|nl`; English is the default.

## Login

Since v0.3 every `/api/*` call needs a login, except `/api/health`, `/api/info`, `/api/i18n/*`
and the `/api/auth/*` calls below. The web interface logs in with a session cookie
(`pilot_session`, HttpOnly, SameSite=Strict, 30 days). Scripts can instead send
`Authorization: Bearer <token>` when `PILOT_API_TOKEN` is set in `/etc/pilot/pilot.env`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/auth/state` | `{setup_required, authenticated, user}` |
| POST | `/api/auth/setup` | `{username, password}` create the first administrator (only while none exists) |
| POST | `/api/auth/login` | `{username, password}` start a session |
| POST | `/api/auth/logout` | end the session |
| POST | `/api/auth/password` | `{current, new}` change the password (logs out other sessions) |

Passwords are stored as argon2id hashes, minimum 8 characters.

## Overview

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Liveness check |
| GET | `/api/info` | Name, version, git commit, channel (`production`/`test`), languages, host, uptime |
| GET | `/api/status` | Engine (clock, buffering, uptime), input (incl. `forced`), outputs |
| POST | `/api/input/source` | `{"source":"auto"\|"push"\|"srt"\|"primary"\|"backup"\|"file"}` pin the input to one source, or `auto` to return to automatic failover (v0.3.1; `push`/`srt` v0.3.2) |
| GET | `/api/config` | Full active configuration |
| PUT | `/api/config` | Replace the configuration |
| PATCH | `/api/config` | JSON merge patch (RFC 7386), e.g. `{"rds":{"ps":"RADIO 1"}}` |
| GET | `/api/config/defaults` | Factory configuration |
| GET | `/api/chain` | Signal chain overview: every stage with name, on/off and live value |
| GET | `/api/meters` | Latest meter snapshot |
| WS | `/api/ws` | Meter stream (~20/s); every second also engine and input status |
| POST | `/api/meters/reset-loudness` | Restart the integrated LUFS measurement |
| GET | `/api/spectrum?bins=512` | MPX spectrum 0–96 kHz in dB (0 dB = 100 % modulation sine) |
| GET | `/api/devices` | ALSA playback devices for the output settings |
| POST | `/api/rds/radiotext` | `{"text":"..."}` set RadioText now (overrides until the next title) |
| GET | `/api/presets` | Processing presets |
| POST | `/api/presets` | `{"name","description","processing"?}` save (current processing if omitted) |
| GET / DELETE | `/api/presets/{name}` | Read or remove a preset |
| POST | `/api/presets/{name}/apply` | Load the preset's processing section |
| POST | `/api/presets/import/stereotool?filename=` | Raw Stereo Tool `.sts` file as body (max 8 MB). Returns `{name, st_version, processing, mapped[], skipped[], notes[], st_bands}`; nothing is saved or applied. 422 when the file is not a Stereo Tool preset |
| GET | `/api/i18n/{en\|nl}` | String table |
| GET | `/api/log?limit=100` | Audit log (config changes, presets, RadioText) |

`PUT` and `PATCH` return `{"config": …, "adjusted": [fields], "notice"?: "..."}`. Values
outside their range are clamped and listed in `adjusted`. **Hard limits** cannot be raised:
`limits.max_deviation_khz` ≤ 75 and `limits.mpx_power_dbr` ≤ +3.

## Configuration sections

- `input`: `url`, `backup_url`, `fallback_file`, `decoder` (`auto`/`ffmpeg`/`native`),
  `buffer_ms`, `gain_db`, `failover_s`, `push` (direct Icecast-source receiver: `enabled`,
  `bind`, `port` (TCP, default 8010), `mount`, `user`, `password`), `srt` (SRT listener:
  `enabled`, `bind`, `port` (UDP, default 9000), `passphrase`, `latency_ms`). Priority:
  push → SRT → primary → backup → file. `GET /api/status` → `input.push` / `input.srt`
  show whether the receivers listen and who is connected (v0.3.2).
- Push receiver (on its own port): `SOURCE` or `PUT /<mount>` with Basic auth; title updates via
  `GET /admin/metadata?mode=updinfo&mount=/<mount>&song=…` (Basic auth) or
  `GET /admin.cgi?mode=updinfo&pass=…&song=…`.
- `processing`: `bypass`, `agc`, `multiband` (4 crossovers, 5 bands with threshold, ratio,
  knee, attack, release, makeup, gain), `emphasis` (`50us`/`75us`/`off`), `limiter`, `clipper`,
  `modules` (17 extra modules, all `enabled: false` by default, v0.3.6; see
  [processing-modules.md](processing-modules.md)).
- `stereo`: `stereo`, `pilot_pct`, `pilot_phase_deg`.
- `rds`: `enabled`, `injection_pct`, `pi`, `ps`, `rt`, `dynamic_rt`, `rt_template`
  (`{song}`, `{artist}`, `{title}`, `{station}`), `pty`, `tp`, `ta`, `ms`, `af_mhz`, `ct`,
  `lps` (Long PS, max 32 bytes UTF-8, sent in group 15A; empty = off, v0.3.3),
  `ps_scroll` (`enabled`, `text` max 128 chars with the same placeholders, `mode` `word`|`char`,
  `step_ms` 500–20000, `hold_s` 0–600 = normal PS between runs; v0.3.3),
  `rds2` (`enabled`, `streams`, `injection_pct`).
- `limits`: `max_deviation_khz`, `mpx_power_enabled`, `mpx_power_dbr`.
- `outputs`: `micrompx` (ALSA loopback device, level, encoder status URL), `soundcard`
  (device, `mpx`/`audio` mode, level), `sdr` (upsample, I/Q format, command), `stream`
  (Icecast URL, `mp3`/`aac`, bitrate), `aes67` (MPX over IP, v0.3.8: `dest` multicast or
  unicast IPv4, `port` even, `ttl`, `ptime_us` 125|250|1000|2000, `bits` 24|16,
  `payload_type` 96–127, `interface_ip`, `sap`, `session_name`, `dscp`, `level_db`).

`GET /api/outputs/aes67.sdp` returns the SDP of the MPX-over-IP output (login required),
e.g. for `ffplay -protocol_whitelist file,udp,rtp pilot-mpx.sdp` or an AES67 receiver.

See `engine/src/config.rs` for every field, default and range.

## Meter snapshot

```json
{
  "seq": 1234,
  "input_peak_db": [-6.1, -6.4], "input_loudness": {"momentary": -18.2, "short_term": -18.9, "integrated": -19.4},
  "output_loudness": {...}, "output_peak_db": [...],
  "agc_gain_db": 2.0, "agc_gated": false, "band_gr_db": [1.2, 2.0, 2.4, 1.1, 0.4],
  "limiter_gr_db": 0.8, "clipper_activity": 0.02,
  "modules": {"declip_per_s": 0, "pnr_db": 0, "gate_db": 0, "dynamics_db": 0, "post_agc_gr_db": 0,
              "mb3_gr_db": [0, 0, 0, 0, 0, 0], "singleband_gr_db": 0, "width": 0.3, "hiss_db": 0, "bass_clip": 0},
  "deviation_khz": 71.8, "deviation_hold_khz": 74.6, "max_deviation_khz": 75,
  "mpx_power_dbr": 2.7, "mpx_power_limit_dbr": 3, "bs412_gain_db": -0.4,
  "composite_limiter_db": -0.1, "hard_clips": 0,
  "pilot_khz": 6.75, "rds_khz": 3.0, "rds_ps": "PILOT   ", "rds_lps": "", "rds_rt": "Artist - Title",
  "dsp_load": 0.12
}
```
