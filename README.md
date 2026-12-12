# PILOT — FM MPX / RDS audio processor

Broadcast audio processor for FM: Icecast input (MP3/AAC), full processing chain,
stereo MPX with 19 kHz pilot, RDS/RDS2, hard MPX limits (75 kHz deviation, BS.412 MPX power)
and output to MicroMPX, sound card, SDR, stream or MPX over IP (AES67/RTP, 192 kHz). Configured through a web interface (EN/NL).

- Brand style: [`branding/`](branding/README.md)
- Design (phase 1): [`docs/fase-1-ontwerp.md`](docs/fase-1-ontwerp.md)
- Audio engine (phase 2): [`docs/fase-2-engine.md`](docs/fase-2-engine.md) · API: [`docs/api.md`](docs/api.md)
- Web interface (phase 3): [`docs/fase-3-webinterface.md`](docs/fase-3-webinterface.md)

## Engine

```
cd engine
cargo test --release          # DSP, RDS, limits, storage
cargo run --release -- serve --listen 0.0.0.0:8080 --db ./pilot.db
cargo run --release -- render input.mp3 mpx.wav --seconds 30
```

## Web interface

```
cd ui
npm ci
PILOT_ENGINE=http://127.0.0.1:8080 npm run dev   # development, proxies /api to the engine
npm run build                                    # production build in ui/dist
```

The engine serves the build from `PILOT_UI_DIR` (default `/usr/share/pilot/ui`).

Install on Debian 13 (native, systemd): `sudo deploy/install.sh --channel test`.

Branches: `main` = production, `test` = test.
