// Mirrors engine/src/config.rs and the API responses (docs/api.md).

export interface Band {
  enabled: boolean; threshold_db: number; ratio: number; knee_db: number;
  attack_ms: number; release_ms: number; makeup_db: number; gain_db: number;
}

export interface Config {
  input: {
    url: string; backup_url: string; fallback_file: string;
    decoder: "auto" | "ffmpeg" | "native"; buffer_ms: number; gain_db: number; failover_s: number;
    push: { enabled: boolean; bind: string; port: number; mount: string; user: string; password: string };
    srt: { enabled: boolean; bind: string; port: number; passphrase: string; latency_ms: number };
  };
  processing: {
    bypass: boolean;
    agc: { enabled: boolean; target_db: number; max_gain_db: number; min_gain_db: number; gate_db: number; attack_db_s: number; release_db_s: number };
    multiband: { enabled: boolean; crossovers_hz: number[]; bands: Band[] };
    emphasis: "50us" | "75us" | "off";
    limiter: { enabled: boolean; ceiling_db: number; drive_db: number; release_ms: number };
    clipper: { enabled: boolean; drive_db: number; knee: number };
    modules: Modules;
  };
  stereo: { stereo: boolean; pilot_pct: number; pilot_phase_deg: number };
  rds: {
    enabled: boolean; injection_pct: number; pi: string; ps: string; rt: string; dynamic_rt: boolean;
    rt_template: string; pty: number; tp: boolean; ta: boolean; ms: boolean; af_mhz: number[]; ct: boolean;
    lps: string;
    ps_scroll: { enabled: boolean; text: string; mode: "word" | "char"; step_ms: number; hold_s: number };
    rds2: { enabled: boolean; streams: number; injection_pct: number };
  };
  limits: { max_deviation_khz: number; mpx_power_enabled: boolean; mpx_power_dbr: number };
  outputs: {
    micrompx: { enabled: boolean; device: string; level_db: number; encoder_status_url: string };
    soundcard: { enabled: boolean; device: string; mode: "mpx" | "audio"; level_db: number };
    sdr: { enabled: boolean; upsample: number; format: "cs8" | "cs16" | "cf32"; command: string };
    stream: { enabled: boolean; url: string; codec: "mp3" | "aac"; bitrate_kbps: number };
    aes67: {
      enabled: boolean; dest: string; port: number; ttl: number; ptime_us: 125 | 250 | 1000 | 2000; bits: 16 | 24;
      payload_type: number; interface_ip: string; sap: boolean; session_name: string; dscp: number; level_db: number;
    };
  };
}

export type EqKind = "peak" | "low_shelf" | "high_shelf" | "low_pass" | "high_pass";
export interface EqBand { enabled: boolean; kind: EqKind; freq_hz: number; gain_db: number; q: number }
export interface Compressor { enabled: boolean; threshold_db: number; ratio: number; knee_db: number; attack_ms: number; release_ms: number; makeup_db: number }

/** Extra processing modules (engine/src/modules_config.rs). All off by default. */
export interface Modules {
  declipper: { enabled: boolean; threshold: number; max_restore_db: number };
  pnr: { enabled: boolean; reduction_db: number; sensitivity_db: number; learn_s: number };
  delossifier: { enabled: boolean; strength: number; min_freq_hz: number; smoothing: number };
  noise_gate: { enabled: boolean; threshold_db: number; range_db: number; attack_ms: number; hold_ms: number; release_ms: number };
  phase_eq: { enabled: boolean; sections: { enabled: boolean; freq_hz: number; q: number }[] };
  phase_rotator: { enabled: boolean; freq_hz: number; stages: number };
  natural_dynamics: { enabled: boolean; crossovers_hz: number[]; amount: number[]; max_db: number; speed_ms: number };
  post_agc: Compressor;
  equalizer: { enabled: boolean; bands: EqBand[] };
  true_bass: { enabled: boolean; freq_hz: number; amount_db: number; sub_cut_db: number; drive_db: number };
  mb3: { enabled: boolean; bands_used: number; crossovers_hz: number[]; bands: Band[] };
  singleband: { enabled: boolean; drive_db: number; threshold_db: number; ratio: number; knee_db: number; attack_ms: number; release_ms: number; output_db: number };
  stereo_delay: { enabled: boolean; delay_ms: number; amount: number; max_width: number; low_hz: number; high_hz: number };
  lr_reverb: { enabled: boolean; wet: number; room_size: number; damping: number; predelay_ms: number };
  fm_hiss: { enabled: boolean; freq_hz: number; reduction_db: number; dynamic: boolean };
  bass_clipper: { enabled: boolean; freq_hz: number; threshold_db: number; harmonics_hz: number };
  output_filter: { enabled: boolean; highpass_hz: number; highpass_order: number; lowpass_hz: number };
}
export type ModuleId = keyof Modules;

export interface ModuleMeters {
  declip_per_s: number; pnr_db: number; gate_db: number; dynamics_db: number; post_agc_gr_db: number;
  mb3_gr_db: number[]; singleband_gr_db: number; width: number; hiss_db: number; bass_clip: number;
}

export type Section = keyof Config;

export interface Loudness { momentary: number; short_term: number; integrated: number }

export interface Meters {
  seq: number;
  input_peak_db: [number, number]; input_loudness: Loudness;
  output_loudness: Loudness; output_peak_db: [number, number];
  agc_gain_db: number; agc_gated: boolean; band_gr_db: number[]; modules?: ModuleMeters;
  limiter_gr_db: number; clipper_activity: number;
  deviation_khz: number; deviation_hold_khz: number; mpx_power_dbr: number;
  bs412_gain_db: number; composite_limiter_db: number; hard_clips: number;
  pilot_khz: number; rds_khz: number; max_deviation_khz: number; mpx_power_limit_dbr: number;
  rds_ps: string; rds_lps: string; rds_rt: string; dsp_load: number;
}

export interface InputStatus {
  source: string; url: string; connected: boolean; codec: string; decoder: string;
  sample_rate: number; channels: number; station: string; now_playing: string;
  buffer_ms: number; target_ms: number; drift_ppm: number; reconnects: number; last_error: string; forced: string;
  push: { listening: boolean; endpoint: string; client: string; agent: string; error: string };
  srt: { listening: boolean; endpoint: string; connected: boolean; encrypted: boolean; error: string };
}

export interface EngineStatus {
  running: boolean; hardware_clock: boolean; input_underruns: number; buffering: boolean;
  uptime_s: number; realtime_priority: boolean;
}

export interface OutputStatus {
  name: string; enabled: boolean; running: boolean; role: string; target: string;
  sample_rate: number; format: string; underruns: number; overruns: number; error: string; detail: string;
}

export interface Status { engine: EngineStatus; input: InputStatus; outputs: OutputStatus[] }

export interface Info {
  name: string; version: string; git: string; channel: string; languages: string[]; host: string; uptime_s: number;
}

export interface Preset { name: string; description: string; updated_at: string }
export interface LogEntry { id: number; at: string; action: string; detail: string }
