// The extra processing modules: one list per group, each module with its switch, a
// live value and its controls. Driven by the MODULES table so engine and UI stay in step.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Knob } from "./Knob";
import { Panel, Seg, Tag, Toggle, fmt } from "./ui";
import type { EqBand, ModuleId, ModuleMeters, Modules as Mods } from "../types";

type Unit = "db" | "ms" | "hz" | "pct" | "ratio" | "n" | "s" | "x";
interface Param { key: string; min: number; max: number; step: number; unit: Unit; log?: boolean }
export type Group = "repair" | "tone" | "dynamics" | "bass" | "stereo" | "output";
interface ModDef { id: ModuleId; group: Group; params: Param[]; meter?: (m: ModuleMeters) => string; level?: (m: ModuleMeters) => number }

const db = (v: number, d = 1) => `${fmt.signed(v, d)} dB`;
/** A reduction shown as "−3.2 dB", or "0.0 dB" when there is none. */
const red = (v: number) => (v < 0.05 ? "0.0 dB" : `−${v.toFixed(1)} dB`);
export const hz = (f: number) => (f >= 1000 ? `${(f / 1000).toFixed(f % 1000 ? 1 : 0)} kHz` : `${Math.round(f)} Hz`);
const ms = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${v < 10 ? v.toFixed(1) : Math.round(v)} ms`);
const show = (u: Unit, v: number) =>
  u === "db" ? db(v) : u === "ms" ? ms(v) : u === "hz" ? hz(v) : u === "pct" ? `${Math.round(v * 100)} %` :
  u === "ratio" ? `${v.toFixed(1)} : 1` : u === "s" ? `${v.toFixed(0)} s` : u === "x" ? v.toFixed(3) : String(Math.round(v));

const P = (key: string, min: number, max: number, step: number, unit: Unit, log = false): Param => ({ key, min, max, step, unit, log });
const comp = [P("threshold_db", -50, 0, 0.5, "db"), P("ratio", 1, 20, 0.1, "ratio", true), P("knee_db", 0, 24, 0.5, "db"),
  P("attack_ms", 0.1, 1000, 0.1, "ms", true), P("release_ms", 5, 5000, 5, "ms", true)];

export const MODULES: ModDef[] = [
  { id: "declipper", group: "repair", params: [P("threshold", 0.8, 0.999, 0.001, "x"), P("max_restore_db", 0, 12, 0.5, "db")],
    meter: (m) => `${m.declip_per_s.toFixed(0)} /s`, level: (m) => Math.min(1, m.declip_per_s / 200) },
  { id: "pnr", group: "repair", params: [P("reduction_db", 0, 30, 0.5, "db"), P("sensitivity_db", 0, 15, 0.5, "db"), P("learn_s", 1, 60, 1, "s", true)],
    meter: (m) => red(m.pnr_db), level: (m) => Math.min(1, m.pnr_db / 12) },
  { id: "delossifier", group: "repair", params: [P("strength", 0, 1, 0.01, "pct"), P("min_freq_hz", 600, 12000, 50, "hz", true), P("smoothing", 0, 1, 0.01, "pct")] },
  { id: "noise_gate", group: "repair", params: [P("threshold_db", -90, -20, 1, "db"), P("range_db", 0, 80, 1, "db"), P("attack_ms", 0.1, 100, 0.1, "ms", true),
    P("hold_ms", 0, 2000, 10, "ms"), P("release_ms", 5, 5000, 5, "ms", true)],
    meter: (m) => db(m.gate_db), level: (m) => Math.min(1, -m.gate_db / 20) },
  { id: "phase_eq", group: "tone", params: [] },
  { id: "phase_rotator", group: "tone", params: [P("freq_hz", 50, 1500, 10, "hz", true), P("stages", 1, 8, 1, "n")] },
  { id: "equalizer", group: "tone", params: [] },
  { id: "natural_dynamics", group: "dynamics", params: [P("max_db", 0, 12, 0.5, "db"), P("speed_ms", 20, 1000, 5, "ms", true)],
    meter: (m) => `+${m.dynamics_db.toFixed(1)} dB`, level: (m) => Math.min(1, m.dynamics_db / 6) },
  { id: "post_agc", group: "dynamics", params: [...comp, P("makeup_db", 0, 24, 0.5, "db")],
    meter: (m) => red(m.post_agc_gr_db), level: (m) => Math.min(1, m.post_agc_gr_db / 12) },
  { id: "mb3", group: "dynamics", params: [],
    meter: (m) => red(Math.max(...m.mb3_gr_db)), level: (m) => Math.min(1, Math.max(...m.mb3_gr_db) / 12) },
  { id: "singleband", group: "dynamics", params: [P("drive_db", -12, 12, 0.1, "db"), ...comp, P("output_db", -12, 12, 0.1, "db")],
    meter: (m) => red(m.singleband_gr_db), level: (m) => Math.min(1, m.singleband_gr_db / 12) },
  { id: "true_bass", group: "bass", params: [P("freq_hz", 40, 160, 1, "hz"), P("amount_db", -30, 6, 0.5, "db"), P("sub_cut_db", 0, 18, 0.5, "db"), P("drive_db", 0, 24, 0.5, "db")] },
  { id: "bass_clipper", group: "bass", params: [P("freq_hz", 50, 300, 1, "hz", true), P("threshold_db", -18, 0, 0.1, "db"), P("harmonics_hz", 80, 1000, 5, "hz", true)],
    meter: (m) => `${(m.bass_clip * 100).toFixed(1)} %`, level: (m) => Math.min(1, m.bass_clip / 0.2) },
  { id: "stereo_delay", group: "stereo", params: [P("delay_ms", 1, 30, 0.1, "ms"), P("amount", 0, 1, 0.01, "pct"), P("max_width", 0.05, 1, 0.01, "pct"),
    P("low_hz", 50, 2000, 10, "hz", true), P("high_hz", 400, 15000, 50, "hz", true)],
    meter: (m) => `${Math.round(m.width * 100)} %`, level: (m) => Math.min(1, m.width) },
  { id: "lr_reverb", group: "stereo", params: [P("wet", 0, 1, 0.01, "pct"), P("room_size", 0, 1, 0.01, "pct"), P("damping", 0, 1, 0.01, "pct"), P("predelay_ms", 0, 100, 1, "ms")] },
  { id: "fm_hiss", group: "stereo", params: [P("freq_hz", 2000, 14000, 100, "hz", true), P("reduction_db", 0, 30, 0.5, "db")],
    meter: (m) => red(m.hiss_db), level: (m) => Math.min(1, m.hiss_db / 12) },
  { id: "output_filter", group: "output", params: [P("highpass_hz", 0, 200, 1, "hz"), P("lowpass_hz", 4000, 15000, 50, "hz", true)] },
];
export const GROUPS: Group[] = ["repair", "tone", "dynamics", "bass", "stereo", "output"];

// ------------------------------------------------------------------ EQ curve

const FS = 48000;
function biquad(b: EqBand): [number, number, number, number, number] {
  const w = (2 * Math.PI * b.freq_hz) / FS, s = Math.sin(w), c = Math.cos(w);
  const q = b.kind === "low_shelf" || b.kind === "high_shelf" ? Math.min(b.q, 2) : b.q;
  const al = s / (2 * q), A = Math.pow(10, b.gain_db / 40), k = 2 * Math.sqrt(A) * al;
  let r: number[];
  switch (b.kind) {
    case "peak": r = [1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A]; break;
    case "low_shelf": r = [A * (A + 1 - (A - 1) * c + k), 2 * A * (A - 1 - (A + 1) * c), A * (A + 1 - (A - 1) * c - k), A + 1 + (A - 1) * c + k, -2 * (A - 1 + (A + 1) * c), A + 1 + (A - 1) * c - k]; break;
    case "high_shelf": r = [A * (A + 1 + (A - 1) * c + k), -2 * A * (A - 1 + (A + 1) * c), A * (A + 1 + (A - 1) * c - k), A + 1 - (A - 1) * c + k, 2 * (A - 1 - (A + 1) * c), A + 1 - (A - 1) * c - k]; break;
    case "low_pass": r = [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al]; break;
    default: r = [(1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al];
  }
  return [r[0] / r[3], r[1] / r[3], r[2] / r[3], r[4] / r[3], r[5] / r[3]];
}
function magDb(cf: [number, number, number, number, number], f: number) {
  const w = (2 * Math.PI * f) / FS;
  const re = (a: number, b: number, c: number) => a + b * Math.cos(w) + c * Math.cos(2 * w);
  const im = (b: number, c: number) => -(b * Math.sin(w) + c * Math.sin(2 * w));
  const [b0, b1, b2, a1, a2] = cf;
  const n = re(b0, b1, b2) ** 2 + im(b1, b2) ** 2, d = re(1, a1, a2) ** 2 + im(a1, a2) ** 2;
  return 10 * Math.log10(n / d);
}

function EqCurve({ bands, sel, onSelect }: { bands: EqBand[]; sel: number; onSelect: (i: number) => void }) {
  const W = 640, H = 170, lo = 20, hi = 20000, range = 18;
  const x = (f: number) => (Math.log(f / lo) / Math.log(hi / lo)) * W;
  const y = (g: number) => H / 2 - (g / range) * (H / 2 - 10);
  const active = bands.filter((b) => b.enabled && (b.kind === "low_pass" || b.kind === "high_pass" || Math.abs(b.gain_db) > 0.01)).map(biquad);
  let d = "";
  for (let i = 0; i <= 200; i++) {
    const f = lo * Math.pow(hi / lo, i / 200);
    const g = Math.max(-range, Math.min(range, active.reduce((a, c) => a + magDb(c, f), 0)));
    d += `${i ? "L" : "M"}${x(f).toFixed(1)} ${y(g).toFixed(1)} `;
  }
  return (
    <svg className="eqcurve" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="EQ">
      <rect width={W} height={H} rx="10" fill="#070C18" />
      <g stroke="rgba(120,160,255,.10)">
        {[100, 1000, 10000].map((f) => <line key={f} x1={x(f)} y1="0" x2={x(f)} y2={H} />)}
        {[-12, -6, 6, 12].map((g) => <line key={g} x1="0" y1={y(g)} x2={W} y2={y(g)} />)}
      </g>
      <line x1="0" y1={y(0)} x2={W} y2={y(0)} stroke="rgba(255,255,255,.18)" />
      <path d={`${d} L${W} ${y(0)} L0 ${y(0)} Z`} fill="rgba(92,225,255,.10)" />
      <path d={d} fill="none" stroke="var(--ion)" strokeWidth="2.5" />
      {bands.map((b, i) => (
        <g key={i} onClick={() => onSelect(i)} style={{ cursor: "pointer" }}>
          <circle cx={x(b.freq_hz)} cy={y(b.kind === "low_pass" || b.kind === "high_pass" ? 0 : b.gain_db)} r={i === sel ? 8 : 6}
            fill={b.enabled ? (i === sel ? "#fff" : "var(--plasma)") : "#2A3550"} stroke="#070C18" strokeWidth="2" />
          <text x={x(b.freq_hz)} y={y(b.kind === "low_pass" || b.kind === "high_pass" ? 0 : b.gain_db) + 4} textAnchor="middle" fontSize="9" fontWeight="700" fill="#070C18">{i + 1}</text>
        </g>
      ))}
      <g fill="#8A9BC0" fontFamily="JetBrains Mono, monospace" fontSize="10">
        <text x={x(100) + 4} y={H - 6}>100</text><text x={x(1000) + 4} y={H - 6}>1k</text><text x={x(10000) + 4} y={H - 6}>10k</text>
        <text x="6" y={y(12) + 4}>+12</text><text x="6" y={y(-12) + 4}>−12</text>
      </g>
    </svg>
  );
}

// ------------------------------------------------------------------ special editors

function Selector({ n, sel, onSel, label, on }: { n: number; sel: number; onSel: (i: number) => void; label: string; on?: (i: number) => boolean }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {Array.from({ length: n }, (_, i) => (
        <button key={i} type="button" className={`${sel === i ? "on" : ""} ${on && !on(i) ? "dim" : ""}`} aria-pressed={sel === i} onClick={() => onSel(i)}>{i + 1}</button>
      ))}
    </div>
  );
}

function Special({ id, mods, set, meters }: { id: ModuleId; mods: Mods; set: (path: string, v: unknown) => void; meters?: ModuleMeters }) {
  const { t } = useTranslation();
  const [sel, setSel] = useState(id === "equalizer" ? 3 : 0);
  if (id === "equalizer") {
    const b = mods.equalizer.bands[sel];
    const bs = (k: string) => (v: unknown) => set(`equalizer.bands.${sel}.${k}`, v);
    const filt = b.kind === "low_pass" || b.kind === "high_pass";
    return (
      <>
        <EqCurve bands={mods.equalizer.bands} sel={sel} onSelect={setSel} />
        <div className="modsub">
          <Selector n={8} sel={sel} onSel={setSel} label={t("proc.mp.band")} on={(i) => mods.equalizer.bands[i].enabled} />
          <Toggle checked={b.enabled} onChange={bs("enabled")} label={`${t("proc.mp.band")} ${sel + 1}`} />
        </div>
        <div className="modsub">
          <Seg value={b.kind} onChange={bs("kind")} options={(["low_shelf", "peak", "high_shelf", "high_pass", "low_pass"] as const).map((k) => ({ value: k, label: t(`proc.eqk.${k}`) }))} />
        </div>
        <div className="paramgrid">
          <Knob label={t("proc.mp.freq_hz")} value={b.freq_hz} min={20} max={15000} step={1} log format={hz} onChange={bs("freq_hz")} disabled={!b.enabled} />
          <Knob label={t("proc.mp.gain_db")} value={b.gain_db} min={-18} max={18} step={0.1} format={(v) => db(v)} onChange={bs("gain_db")} disabled={!b.enabled || filt} />
          <Knob label="Q" value={b.q} min={0.1} max={10} step={0.01} log format={(v) => v.toFixed(2)} onChange={bs("q")} disabled={!b.enabled} />
        </div>
      </>
    );
  }
  if (id === "phase_eq") {
    const sct = mods.phase_eq.sections[sel];
    const ss = (k: string) => (v: unknown) => set(`phase_eq.sections.${sel}.${k}`, v);
    return (
      <>
        <div className="modsub">
          <Selector n={4} sel={sel} onSel={setSel} label={t("proc.mp.section")} on={(i) => mods.phase_eq.sections[i].enabled} />
          <Toggle checked={sct.enabled} onChange={ss("enabled")} label={`${t("proc.mp.section")} ${sel + 1}`} />
        </div>
        <div className="paramgrid">
          <Knob label={t("proc.mp.freq_hz")} value={sct.freq_hz} min={20} max={15000} step={1} log format={hz} onChange={ss("freq_hz")} disabled={!sct.enabled} />
          <Knob label="Q" value={sct.q} min={0.3} max={10} step={0.01} log format={(v) => v.toFixed(2)} onChange={ss("q")} disabled={!sct.enabled} />
        </div>
      </>
    );
  }
  if (id === "natural_dynamics") {
    const n = mods.natural_dynamics;
    return (
      <div className="paramgrid">
        {[0, 1, 2].map((i) => (
          <Knob key={i} label={t(`proc.mp.nd_band${i}`)} value={n.amount[i]} min={0} max={1} step={0.01} format={(v) => `${Math.round(v * 100)} %`} onChange={(v) => set(`natural_dynamics.amount.${i}`, v)} />
        ))}
        <Knob label={t("proc.mp.xo1")} value={n.crossovers_hz[0]} min={60} max={2000} step={5} log format={hz} onChange={(v) => set("natural_dynamics.crossovers_hz.0", v)} />
        <Knob label={t("proc.mp.xo2")} value={n.crossovers_hz[1]} min={300} max={12000} step={10} log format={hz} onChange={(v) => set("natural_dynamics.crossovers_hz.1", v)} />
      </div>
    );
  }
  if (id === "mb3") {
    const mb = mods.mb3;
    const k = Math.min(sel, mb.bands_used - 1);
    const b = mb.bands[k];
    const bs = (key: string) => (v: unknown) => set(`mb3.bands.${k}.${key}`, v);
    const edges = [20, ...mb.crossovers_hz.slice(0, mb.bands_used - 1), 15000];
    return (
      <>
        <div className="modsub">
          <span className="note" style={{ margin: 0 }}>{t("proc.mp.bands_used")}</span>
          <Seg value={mb.bands_used} onChange={(v) => set("mb3.bands_used", v)} options={[2, 3, 4, 5, 6].map((v) => ({ value: v, label: String(v) }))} />
        </div>
        <div className="mb3bars" aria-hidden="true">
          {Array.from({ length: mb.bands_used }, (_, i) => (
            <button key={i} type="button" className={i === k ? "on" : ""} onClick={() => setSel(i)}>
              <span className="lbl">{hz(edges[i])}–{hz(edges[i + 1])}</span>
              <span className="gr"><span style={{ height: `${Math.min(100, ((meters?.mb3_gr_db[i] ?? 0) / 12) * 100)}%` }} /></span>
            </button>
          ))}
        </div>
        <div className="modsub">
          <Selector n={mb.bands_used} sel={k} onSel={setSel} label={t("proc.band")} on={(i) => mb.bands[i].enabled} />
          <Toggle checked={b.enabled} onChange={bs("enabled")} label={`${t("proc.band")} ${k + 1}`} />
        </div>
        <div className="paramgrid">
          {k < mb.bands_used - 1 && (
            <Knob label={t("proc.crossover")} value={mb.crossovers_hz[k]} min={50} max={15000} step={10} log format={hz} onChange={(v) => set(`mb3.crossovers_hz.${k}`, v)} />
          )}
          <Knob label={t("proc.threshold")} value={b.threshold_db} min={-60} max={0} step={0.5} format={(v) => db(v)} onChange={bs("threshold_db")} disabled={!b.enabled} />
          <Knob label={t("proc.ratio")} value={b.ratio} min={1} max={20} step={0.1} log format={(v) => `${v.toFixed(1)} : 1`} onChange={bs("ratio")} disabled={!b.enabled} />
          <Knob label={t("proc.knee")} value={b.knee_db} min={0} max={24} step={0.5} format={(v) => `${v.toFixed(1)} dB`} onChange={bs("knee_db")} disabled={!b.enabled} />
          <Knob label={t("proc.attack")} value={b.attack_ms} min={0.1} max={500} step={0.1} log format={ms} onChange={bs("attack_ms")} disabled={!b.enabled} />
          <Knob label={t("proc.release")} value={b.release_ms} min={5} max={5000} step={5} log format={ms} onChange={bs("release_ms")} disabled={!b.enabled} />
          <Knob label={t("proc.makeup")} value={b.makeup_db} min={0} max={24} step={0.5} format={(v) => db(v)} onChange={bs("makeup_db")} disabled={!b.enabled} />
          <Knob label={t("proc.band_gain")} value={b.gain_db} min={-24} max={12} step={0.5} format={(v) => db(v)} onChange={bs("gain_db")} />
        </div>
      </>
    );
  }
  if (id === "fm_hiss") {
    return (
      <div className="modsub">
        <span className="note" style={{ margin: 0 }}>{t("proc.mp.dynamic")}</span>
        <Toggle checked={mods.fm_hiss.dynamic} onChange={(v) => set("fm_hiss.dynamic", v)} label={t("proc.mp.dynamic")} />
      </div>
    );
  }
  if (id === "output_filter") {
    return (
      <div className="modsub">
        <span className="note" style={{ margin: 0 }}>{t("proc.mp.highpass_order")}</span>
        <Seg value={mods.output_filter.highpass_order} onChange={(v) => set("output_filter.highpass_order", v)} options={[{ value: 2, label: "12 dB/oct" }, { value: 4, label: "24 dB/oct" }]} />
      </div>
    );
  }
  return null;
}

// ------------------------------------------------------------------ the list

/** Number of modules that are switched on. */
export const modulesOn = (m: Mods) => MODULES.filter((d) => m[d.id].enabled).length;

export function ModulesPanel({ mods, set, meters, bypass, initial }: {
  mods: Mods; set: (path: string, v: unknown) => void; meters?: ModuleMeters; bypass: boolean; initial?: string | null;
}) {
  const { t } = useTranslation();
  const start = MODULES.find((d) => d.id === initial);
  const [group, setGroup] = useState<Group>(start?.group ?? "repair");
  const [open, setOpen] = useState<ModuleId | null>(start?.id ?? null);
  const list = MODULES.filter((d) => d.group === group);
  const count = (g: Group) => MODULES.filter((d) => d.group === g && mods[d.id].enabled).length;

  return (
    <Panel title={t("proc.modules")} sub={t("proc.modules_sub")}>
      <div className="modgroups" role="tablist" aria-label={t("proc.modules")}>
        {GROUPS.map((g) => (
          <button key={g} type="button" role="tab" aria-selected={group === g} className={group === g ? "on" : ""} onClick={() => { setGroup(g); setOpen(null); }}>
            {t(`proc.mg.${g}`)}{count(g) > 0 && <i>{count(g)}</i>}
          </button>
        ))}
      </div>
      <p className="note">{t(`proc.mg.${group}_help`)}</p>
      <div className="modlist">
        {list.map((d) => {
          const cfg = mods[d.id] as unknown as Record<string, number | boolean>;
          const on = cfg.enabled as boolean;
          const isOpen = open === d.id;
          const live = on && !bypass && meters && d.meter ? d.meter(meters) : null;
          return (
            <div key={d.id} className={`modrow ${on ? "on" : ""} ${isOpen ? "open" : ""}`}>
              <div className="modhead">
                <button type="button" className="modname" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : d.id)}>
                  <b>{t(`proc.mod.${d.id}.name`)}</b>
                  <span>{t(`proc.mod.${d.id}.desc`)}</span>
                </button>
                {live && (
                  <span className="modlive">
                    <span className="mono">{live}</span>
                    <span className="bar"><span style={{ width: `${(d.level?.(meters!) ?? 0) * 100}%` }} /></span>
                  </span>
                )}
                {!on && <Tag>{t("common.off")}</Tag>}
                <Toggle checked={on} onChange={(v) => { set(`${d.id}.enabled`, v); if (v) setOpen(d.id); }} label={t(`proc.mod.${d.id}.name`)} />
              </div>
              {isOpen && (
                <div className="modbody">
                  <p className="note" style={{ marginTop: 0 }}>{t(`proc.mod.${d.id}.help`)}</p>
                  {d.params.length > 0 && (
                    <div className="paramgrid">
                      {d.params.map((p) => (
                        <Knob key={p.key} label={t(`proc.mp.${p.key}`)} value={cfg[p.key] as number} min={p.min} max={p.max} step={p.step} log={p.log}
                          format={(v) => (p.key === "highpass_hz" && v < 10 ? t("common.off") : p.key === "lowpass_hz" && v >= 14990 ? t("common.off") : show(p.unit, v))}
                          onChange={(v) => set(`${d.id}.${p.key}`, v)} disabled={!on} />
                      ))}
                    </div>
                  )}
                  <Special id={d.id} mods={mods} set={set} meters={meters} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
