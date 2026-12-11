import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { del, post } from "../api";
import { Knob } from "../components/Knob";
import { ModulesPanel, modulesOn } from "../components/Modules";
import { StImport } from "../components/StImport";
import { ApplyBar, Panel, Seg, Tag, Toggle, ToggleLine, fmt } from "../components/ui";
import { useMeters } from "../meters";
import { usePresets } from "../presets";
import { useApp, useDraft } from "../store";
import type { Band, Config } from "../types";

type Proc = Config["processing"];
type Stage = "agc" | "multiband" | "modules" | "emphasis" | "limiter" | "clipper" | "bypass";
const STAGES: Stage[] = ["agc", "multiband", "modules", "emphasis", "limiter", "clipper", "bypass"];

const hz = (f: number) => (f >= 1000 ? `${(f / 1000).toFixed(f % 1000 ? 1 : 0)} kHz` : `${Math.round(f)} Hz`);
const db = (v: number, d = 1) => `${fmt.signed(v, d)} dB`;
const ms = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${v < 10 ? v.toFixed(1) : Math.round(v)} ms`);

// ----------------------------------------------------------------- band graph

const F_LO = 20, F_HI = 20000;

/** Five bands on a log axis. Drag a crossover line to move it; click a band to edit it. */
function BandGraph({ p, sel, onSelect, onCrossover }: {
  p: Proc; sel: number; onSelect: (i: number) => void; onCrossover: (i: number, f: number) => void;
}) {
  const { t } = useTranslation();
  const m = useMeters();
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(900);
  const drag = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(280, el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = 240, top = 22, bot = 200;
  const x = (f: number) => (Math.log(f / F_LO) / Math.log(F_HI / F_LO)) * w;
  const f = (px: number) => F_LO * Math.pow(F_HI / F_LO, Math.max(0, Math.min(1, px / w)));
  const xo = p.multiband.crossovers_hz;
  const edges = [F_LO, ...xo, F_HI];
  const names = [t("proc.b.low"), t("proc.b.lowmid"), t("proc.b.mid"), t("proc.b.highmid"), t("proc.b.high")];
  const small = w < 560;

  const move = (clientX: number) => {
    const i = drag.current;
    if (i === null || !wrap.current) return;
    const r = wrap.current.getBoundingClientRect();
    const lo = i === 0 ? 50 : xo[i - 1] * 1.25;
    const hi = i === xo.length - 1 ? 12000 : xo[i + 1] / 1.25;
    const v = Math.round(Math.max(lo, Math.min(hi, f(clientX - r.left))) / 10) * 10;
    if (v !== xo[i]) onCrossover(i, v);
  };

  return (
    <div ref={wrap}>
      <svg className="bandgraph" viewBox={`0 0 ${w} ${H}`} style={{ height: H }} role="group" aria-label={t("proc.graph_label")}
        onPointerMove={(e) => move(e.clientX)} onPointerUp={() => (drag.current = null)} onPointerCancel={() => (drag.current = null)}>
        <g stroke="rgba(120,160,255,.10)">
          {[50, 100, 140, 180].map((y) => <line key={y} x1="0" y1={y} x2={w} y2={y} />)}
        </g>
        {p.multiband.bands.map((b, i) => {
          const x0 = x(edges[i]), x1 = x(edges[i + 1]);
          const gr = m?.band_gr_db[i] ?? 0;
          const grH = Math.min(1, gr / 15) * (bot - top - 40);
          const mid = (x0 + x1) / 2;
          return (
            <g key={i} className="band" onClick={() => onSelect(i)} opacity={b.enabled && p.multiband.enabled ? 1 : 0.45}>
              <rect x={x0} y={top} width={x1 - x0} height={bot - top}
                fill={i === sel ? "rgba(92,225,255,.18)" : `rgba(92,225,255,${i % 2 ? 0.08 : 0.05})`}
                stroke={i === sel ? "var(--ion)" : "none"} strokeWidth="1.5" />
              <rect x={mid - Math.min(20, (x1 - x0) / 4)} y={top} width={Math.min(40, (x1 - x0) / 2)} height={Math.max(0, grH)} rx="3" fill="var(--plasma)" />
              <text x={mid} y={128} textAnchor="middle" fill="#E8F1FF" fontWeight="700" fontSize={small ? 11 : 13} fontFamily="Manrope, sans-serif">
                {small ? i + 1 : names[i]}
              </text>
              <text x={mid} y={146} textAnchor="middle" fill="#CDBDFF" fontSize="11" fontFamily="JetBrains Mono, monospace">
                {b.enabled ? (gr < 0.05 ? "0.0" : `−${gr.toFixed(1)}`) : t("common.off")}
              </text>
            </g>
          );
        })}
        {xo.map((fr, i) => {
          const cx = x(fr);
          const showLabel = i === 0 || cx - x(xo[i - 1]) > 64;
          return (
            <g key={i} className="xo" tabIndex={0} role="slider" aria-label={`${t("proc.crossover")} ${i + 1}`} aria-valuenow={fr} aria-valuetext={hz(fr)}
              onPointerDown={(e) => { e.preventDefault(); (e.currentTarget.ownerSVGElement as SVGSVGElement).setPointerCapture(e.pointerId); drag.current = i; }}
              onKeyDown={(e) => {
                const k = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0;
                if (!k) return;
                e.preventDefault();
                const lo = i === 0 ? 50 : xo[i - 1] * 1.25, hi = i === xo.length - 1 ? 12000 : xo[i + 1] / 1.25;
                onCrossover(i, Math.round(Math.max(lo, Math.min(hi, fr * (1 + k * (e.shiftKey ? 0.1 : 0.02)))) / 10) * 10);
              }}>
              <line x1={cx} y1={top - 8} x2={cx} y2={bot + 6} stroke="transparent" strokeWidth="18" />
              <line x1={cx} y1={top - 8} x2={cx} y2={bot + 6} stroke="#E8F1FF" strokeWidth="2" />
              <circle cx={cx} cy={bot + 6} r="7" fill="#E8F1FF" />
              {showLabel && <text x={cx + (i === xo.length - 1 && cx > w - 70 ? -6 : 6)} y={H - 10} textAnchor={i === xo.length - 1 && cx > w - 70 ? "end" : "start"}
                fill="#A9B8D6" fontSize="11.5" fontFamily="JetBrains Mono, monospace">{hz(fr)}</text>}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** Static compressor curve for one band (−60 … 0 dB in and out). */
function Curve({ b }: { b: Band }) {
  const S = 220, lo = -60;
  const pos = (v: number) => ((v - lo) / -lo) * S;
  const out = (i: number) => {
    const T = b.threshold_db, K = b.knee_db, R = b.ratio;
    if (2 * (i - T) < -K) return i;
    if (K > 0 && 2 * Math.abs(i - T) <= K) return i + ((1 / R - 1) * (i - T + K / 2) ** 2) / (2 * K);
    return T + (i - T) / R;
  };
  let d = "";
  for (let i = lo; i <= 0; i += 0.5) d += `${d ? "L" : "M"}${pos(i).toFixed(1)} ${(S - pos(out(i))).toFixed(1)} `;
  return (
    <svg viewBox={`0 0 ${S} ${S}`} style={{ width: "100%", display: "block" }} role="img"
      aria-label={`threshold ${b.threshold_db} dB, ratio ${b.ratio}:1`}>
      <rect x="0" y="0" width={S} height={S} rx="10" fill="#070C18" />
      <g stroke="rgba(120,160,255,.12)">{[1, 2, 3].map((k) => <g key={k}><line x1="0" y1={(S / 4) * k} x2={S} y2={(S / 4) * k} /><line x1={(S / 4) * k} y1="0" x2={(S / 4) * k} y2={S} /></g>)}</g>
      <line x1="0" y1={S} x2={S} y2="0" stroke="rgba(255,255,255,.15)" strokeDasharray="4 4" />
      <path d={d} fill="none" stroke="var(--ion)" strokeWidth="2.5" />
      <circle cx={pos(b.threshold_db)} cy={S - pos(b.threshold_db)} r="5" fill="#fff" />
      <g fill="#8A9BC0" fontFamily="JetBrains Mono, monospace" fontSize="10">
        <text x="6" y="14">out</text><text x={S - 20} y={S - 8}>in</text>
        <text x={Math.min(S - 60, pos(b.threshold_db) + 8)} y={S - pos(b.threshold_db) + 16}>{db(b.threshold_db, 0)}</text>
      </g>
    </svg>
  );
}

// ------------------------------------------------------------------ the rail

function Sound({ draftProc, set, dirty }: { draftProc: Proc; set: (p: Proc) => void; dirty: boolean }) {
  const { t } = useTranslation();
  const { config, savePatch, toast } = useApp();
  const presets = usePresets();
  const [saveOpen, setSaveOpen] = useState(false);
  const [manage, setManage] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  // A is what was on air when you opened this page (or last kept), B is what you have now.
  const [snapA, setSnapA] = useState<Proc | null>(null);
  const [ab, setAb] = useState<{ a: Proc; b: Proc; side: "a" | "b" } | null>(null);
  useEffect(() => {
    if (!snapA && config) setSnapA(config.processing);
  }, [config, snapA]);
  const differs = !!snapA && JSON.stringify({ ...snapA, bypass: false }) !== JSON.stringify({ ...draftProc, bypass: false });

  const pick = async (n: string) => {
    if (manage) {
      if (confirm !== n) { setConfirm(n); setTimeout(() => setConfirm(null), 4000); return; }
      try { await del(`/api/presets/${encodeURIComponent(n)}`); setConfirm(null); presets.reload(); } catch (e) { toast((e as Error).message, "err"); }
      return;
    }
    if (dirty) { toast(t("proc.apply_first"), "warn"); return; }
    await presets.apply(n, t("proc.preset_loaded", { name: n }));
  };
  const save = async () => {
    if (!name.trim()) return;
    try {
      await post("/api/presets", { name: name.trim(), description: desc.trim() });
      toast(t("proc.preset_saved", { name: name.trim() }));
      setName(""); setDesc(""); setSaveOpen(false); presets.reload();
    } catch (e) { toast((e as Error).message, "err"); }
  };
  const startAb = async () => {
    if (!snapA) return;
    const b = draftProc;
    setAb({ a: snapA, b, side: "b" });
    if (dirty) await savePatch({ processing: b });
  };
  const sideTo = async (side: "a" | "b") => {
    if (!ab) return;
    setAb({ ...ab, side });
    await savePatch({ processing: ab[side] });
  };
  const keep = async (side: "a" | "b") => {
    if (!ab) return;
    const v = ab[side];
    if (ab.side !== side) await savePatch({ processing: v });
    set(v);
    setSnapA(v);
    setAb(null);
    toast(t("proc.ab_kept", { side: side.toUpperCase() }));
  };

  return (
    <Panel title={t("proc.sound")} right={presets.list.length > 0 &&
      <button className="btn sm ghost" onClick={() => { setManage(!manage); setConfirm(null); }}>{manage ? t("common.done") : t("proc.manage")}</button>}>
      <div className="presetgrid">
        {presets.list.map((p) => {
          const on = presets.active === p.name;
          return (
            <button type="button" key={p.name} className={on && !manage ? "on" : ""} aria-pressed={on} onClick={() => pick(p.name)}
              style={manage ? { borderColor: "rgba(255,77,106,.45)" } : undefined}>
              <b>{p.name}</b>
              <span>{manage ? (confirm === p.name ? t("common.confirm_delete") : t("common.delete")) : on ? t("proc.on_air") : t(`proc.pdesc.${p.name}`, { defaultValue: p.description || " " })}</span>
            </button>
          );
        })}
      </div>
      {!presets.list.length && <div className="empty">{t("proc.no_presets")}</div>}
      {!presets.active && presets.list.length > 0 && <p className="note" style={{ marginTop: 10 }}>{t("proc.custom_note")}</p>}

      {ab ? (
        <div className="abseg">
          <div className="seg" role="group" aria-label="A/B">
            {(["a", "b"] as const).map((s) => (
              <button key={s} type="button" className={ab.side === s ? "on" : ""} aria-pressed={ab.side === s} onClick={() => sideTo(s)}>{s.toUpperCase()}</button>
            ))}
          </div>
          <span className="note" style={{ flex: "1 1 120px", margin: 0 }}>{ab.side === "a" ? t("proc.ab_a") : t("proc.ab_b")}</span>
          <button className="btn sm ghost" onClick={() => keep("a")}>{t("proc.keep", { side: "A" })}</button>
          <button className="btn sm pri" onClick={() => keep("b")}>{t("proc.keep", { side: "B" })}</button>
        </div>
      ) : (
        <div className="abseg">
          <button className="btn sm" disabled={!differs} title={!differs ? t("proc.ab_hint") : undefined} onClick={startAb}>{t("proc.compare")}</button>
          <button className="btn sm" aria-expanded={saveOpen} disabled={dirty} title={dirty ? t("proc.apply_first") : undefined}
            onClick={() => setSaveOpen(!saveOpen)}>{t("proc.save_as")}</button>
          <StImport disabled={dirty} onSaved={presets.reload} apply={presets.apply} />
        </div>
      )}
      {saveOpen && (
        <form className="vstack" style={{ marginTop: 12, gap: 8, display: "flex", flexDirection: "column" }} onSubmit={(e) => { e.preventDefault(); save(); }}>
          <input className="inp" placeholder={t("proc.preset_name")} value={name} maxLength={64} autoFocus aria-label={t("proc.preset_name")} onChange={(e) => setName(e.target.value)} />
          <input className="inp" placeholder={t("proc.preset_desc")} value={desc} aria-label={t("proc.preset_desc")} onChange={(e) => setDesc(e.target.value)} />
          <button type="submit" className="btn sm pri" disabled={!name.trim()}>{t("proc.save_current")}</button>
        </form>
      )}
    </Panel>
  );
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const r1 = (v: number) => Math.round(v * 10) / 10;

/** One slider that moves several settings at once. */
function Macros({ p, set }: { p: Proc; set: (path: string, v: unknown) => void }) {
  const { t } = useTranslation();
  const density = clamp((p.limiter.drive_db + 3) / 0.09, 0, 100);
  const bass = p.multiband.bands[0].gain_db;
  const bright = p.multiband.bands[4].gain_db;
  const rows = [
    { key: "density", v: density, min: 0, max: 100, step: 1, shown: `${Math.round(density)} %`,
      on: (v: number) => { set("limiter.drive_db", r1(-3 + v * 0.09)); set("clipper.drive_db", r1(-1 + v * 0.035)); } },
    { key: "bass", v: bass, min: -6, max: 6, step: 0.5, shown: db(bass),
      on: (v: number) => { set("multiband.bands.0.gain_db", v); set("multiband.bands.1.gain_db", r1(v / 2)); } },
    { key: "bright", v: bright, min: -6, max: 6, step: 0.5, shown: db(bright),
      on: (v: number) => { set("multiband.bands.4.gain_db", v); set("multiband.bands.3.gain_db", r1(v / 2)); } },
  ];
  return (
    <Panel title={t("proc.quick")}>
      {rows.map((r) => (
        <div className="macro" key={r.key}>
          <div className="h"><b>{t(`proc.m.${r.key}`)} <span className="mono" style={{ color: "var(--ion)", fontSize: 12 }}>{r.shown}</span></b><span>{t(`proc.m.${r.key}_ends`)}</span></div>
          <div className="sl">
            <input type="range" min={r.min} max={r.max} step={r.step} value={r.v} aria-label={t(`proc.m.${r.key}`)}
              style={{ ["--p" as string]: `${((r.v - r.min) / (r.max - r.min)) * 100}%` }} onChange={(e) => r.on(parseFloat(e.target.value))} />
          </div>
        </div>
      ))}
      <p className="note">{t("proc.quick_note")}</p>
    </Panel>
  );
}

// ------------------------------------------------------------------ the page

export function Processing() {
  const { t } = useTranslation();
  const m = useMeters();
  const d = useDraft(["processing"]);
  const [params, setParams] = useSearchParams();
  const stage = (STAGES.includes(params.get("stage") as Stage) ? params.get("stage") : "multiband") as Stage;
  const [band, setBand] = useState(2);
  const setStage = (s: Stage) => setParams({ stage: s }, { replace: true });
  const tabs = useRef<HTMLDivElement>(null);
  const p = d.draft?.processing;
  const s = (path: string, v: unknown) => d.set(`processing.${path}`, v);
  if (!p) return null;
  const byp = p.bypass;
  const maxGr = m ? Math.max(...m.band_gr_db) : 0;

  const val: Record<Stage, { v: string; on: boolean }> = {
    agc: { v: m ? db(m.agc_gain_db) : "–", on: p.agc.enabled && !byp },
    multiband: { v: m ? `${maxGr.toFixed(1)} dB` : "–", on: p.multiband.enabled && !byp },
    modules: { v: t("proc.modules_on", { n: modulesOn(p.modules) }), on: modulesOn(p.modules) > 0 && !byp },
    emphasis: { v: p.emphasis === "off" ? t("common.off") : p.emphasis.replace("us", " µs"), on: p.emphasis !== "off" },
    limiter: { v: m ? `${m.limiter_gr_db.toFixed(1)} dB` : "–", on: p.limiter.enabled && !byp },
    clipper: { v: m ? `${(m.clipper_activity * 100).toFixed(1)} %` : "–", on: p.clipper.enabled && !byp },
    bypass: { v: byp ? t("common.on") : t("common.off"), on: byp },
  };
  const b = p.multiband.bands[band];
  const edges = [F_LO, ...p.multiband.crossovers_hz, 15000];
  const bs = (k: keyof Band) => (v: unknown) => s(`multiband.bands.${band}.${k}`, v);
  const names = [t("proc.b.low"), t("proc.b.lowmid"), t("proc.b.mid"), t("proc.b.highmid"), t("proc.b.high")];

  const onTabKey = (e: React.KeyboardEvent) => {
    const i = STAGES.indexOf(stage);
    const n = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : -9;
    if (n === -9) return;
    const next = STAGES[(n + STAGES.length) % STAGES.length];
    setStage(next);
    requestAnimationFrame(() => (tabs.current?.querySelector(`[data-s="${next}"]`) as HTMLElement | null)?.focus());
  };

  return (
    <>
      <div className="stagetabs" role="tablist" aria-label={t("proc.stages")} ref={tabs} onKeyDown={onTabKey}>
        {STAGES.map((x) => (
          <button key={x} type="button" role="tab" data-s={x} aria-selected={stage === x} tabIndex={stage === x ? 0 : -1}
            className={`${stage === x ? "on" : ""} ${val[x].on ? "" : "off"}`} onClick={() => setStage(x)}>
            <b>{t(`proc.st.${x}`)}</b><span>{x !== "bypass" && !val[x].on ? t("common.off") : val[x].v}</span>
          </button>
        ))}
      </div>

      <div className="proc2">
        <div className="main" role="tabpanel" aria-label={t(`proc.st.${stage}`)}>
          {byp && stage !== "bypass" && (
            <div className="notices"><div className="n"><i style={{ background: "var(--warn)" }} /><div><b>{t("notice.bypass")}</b><span>{t("notice.bypass_sub")}</span></div></div></div>
          )}

          {stage === "multiband" && (
            <>
              <Panel title={t("proc.multiband")} sub={t("proc.drag_hint")}
                right={<label className="hstack" style={{ gap: 8 }}><Toggle checked={p.multiband.enabled} onChange={(v) => s("multiband.enabled", v)} label={t("proc.multiband")} />{t("common.on")}</label>}>
                <BandGraph p={p} sel={band} onSelect={setBand} onCrossover={(i, f) => s(`multiband.crossovers_hz.${i}`, f)} />
              </Panel>
              <Panel title={`${t("proc.band")} ${band + 1} · ${names[band]}`}
                sub={`${hz(edges[band])} – ${hz(edges[band + 1])} · ${t("proc.gr_now")} ${(m?.band_gr_db[band] ?? 0).toFixed(1)} dB`}
                right={<>
                  <div className="seg" role="group" aria-label={t("proc.band")}>
                    {[0, 1, 2, 3, 4].map((i) => <button key={i} type="button" className={band === i ? "on" : ""} aria-pressed={band === i} onClick={() => setBand(i)}>{i + 1}</button>)}
                  </div>
                  <Toggle checked={b.enabled} onChange={bs("enabled")} label={`${t("proc.band")} ${band + 1}`} />
                </>}>
                <div className="bandsel">
                  <div className="curve"><Curve b={b} /></div>
                  <div className="knobs">
                    <Knob label={t("proc.threshold")} value={b.threshold_db} min={-60} max={0} step={0.5} format={(v) => db(v)} onChange={bs("threshold_db")} disabled={!b.enabled} />
                    <Knob label={t("proc.ratio")} value={b.ratio} min={1} max={20} step={0.1} log format={(v) => `${v.toFixed(1)} : 1`} onChange={bs("ratio")} disabled={!b.enabled} />
                    <Knob label={t("proc.knee")} value={b.knee_db} min={0} max={24} step={0.5} format={(v) => `${v.toFixed(1)} dB`} onChange={bs("knee_db")} disabled={!b.enabled} />
                    <Knob label={t("proc.attack")} value={b.attack_ms} min={0.1} max={500} step={0.1} log format={ms} onChange={bs("attack_ms")} disabled={!b.enabled} />
                    <Knob label={t("proc.release")} value={b.release_ms} min={5} max={5000} step={5} log format={ms} onChange={bs("release_ms")} disabled={!b.enabled} />
                    <Knob label={t("proc.makeup")} value={b.makeup_db} min={0} max={24} step={0.5} format={(v) => db(v)} onChange={bs("makeup_db")} disabled={!b.enabled} />
                    <Knob label={t("proc.band_gain")} value={b.gain_db} min={-24} max={12} step={0.5} format={(v) => db(v)} onChange={bs("gain_db")} />
                  </div>
                </div>
              </Panel>
            </>
          )}

          {stage === "modules" && (
            <ModulesPanel key={params.get("m") ?? ""} mods={p.modules} set={(path, v) => s(`modules.${path}`, v)} meters={m?.modules} bypass={byp} initial={params.get("m")} />
          )}

          {stage === "agc" && (
            <Panel title="AGC" sub={t("proc.agc_sub")} right={<Toggle checked={p.agc.enabled} onChange={(v) => s("agc.enabled", v)} label="AGC" />}>
              <p className="note" style={{ marginTop: 0 }}>{t("proc.agc_help")}</p>
              <div className="paramgrid">
                <Knob label={t("proc.target")} value={p.agc.target_db} min={-40} max={-6} step={0.5} format={(v) => db(v)} onChange={(v) => s("agc.target_db", v)} />
                <Knob label={t("proc.max_gain")} value={p.agc.max_gain_db} min={0} max={30} step={0.5} format={(v) => db(v)} onChange={(v) => s("agc.max_gain_db", v)} />
                <Knob label={t("proc.min_gain")} value={p.agc.min_gain_db} min={-30} max={0} step={0.5} format={(v) => db(v)} onChange={(v) => s("agc.min_gain_db", v)} />
                <Knob label={t("proc.gate")} value={p.agc.gate_db} min={-80} max={-20} step={1} format={(v) => db(v, 0)} onChange={(v) => s("agc.gate_db", v)} />
                <Knob label={t("proc.attack")} value={p.agc.attack_db_s} min={0.1} max={50} step={0.1} log format={(v) => `${v.toFixed(1)} dB/s`} onChange={(v) => s("agc.attack_db_s", v)} />
                <Knob label={t("proc.release")} value={p.agc.release_db_s} min={0.1} max={50} step={0.1} log format={(v) => `${v.toFixed(1)} dB/s`} onChange={(v) => s("agc.release_db_s", v)} />
              </div>
              <p className="note">{t("proc.agc_now")}: <span className="mono" style={{ color: "var(--ion)" }}>{m ? db(m.agc_gain_db) : "–"}</span>{m?.agc_gated ? ` · ${t("dash.gated")}` : ""}</p>
            </Panel>
          )}

          {stage === "emphasis" && (
            <Panel title={t("proc.emphasis")}>
              <div className="tline">
                <div className="tx"><b>{t("proc.emphasis")}</b><span>{t("proc.emphasis_help")}</span></div>
                <Seg value={p.emphasis} onChange={(v) => s("emphasis", v)} options={[{ value: "50us", label: "50 µs" }, { value: "75us", label: "75 µs" }, { value: "off", label: t("common.off") }]} />
              </div>
              <p className="note">{t("proc.emphasis_note")}</p>
            </Panel>
          )}

          {stage === "limiter" && (
            <Panel title={t("proc.limiter")} right={<Toggle checked={p.limiter.enabled} onChange={(v) => s("limiter.enabled", v)} label={t("proc.limiter")} />}>
              <p className="note" style={{ marginTop: 0 }}>{t("proc.limiter_help")}</p>
              <div className="paramgrid">
                <Knob label={t("proc.drive")} value={p.limiter.drive_db} min={-12} max={12} step={0.1} format={(v) => db(v)} onChange={(v) => s("limiter.drive_db", v)} />
                <Knob label={t("proc.ceiling")} value={p.limiter.ceiling_db} min={-12} max={0} step={0.1} format={(v) => db(v)} onChange={(v) => s("limiter.ceiling_db", v)} />
                <Knob label={t("proc.release")} value={p.limiter.release_ms} min={5} max={2000} step={5} log format={ms} onChange={(v) => s("limiter.release_ms", v)} />
              </div>
              <p className="note">{t("proc.limiter_now")}: <span className="mono" style={{ color: "var(--plasma)" }}>{m ? `${m.limiter_gr_db.toFixed(1)} dB` : "–"}</span></p>
            </Panel>
          )}

          {stage === "clipper" && (
            <Panel title={t("proc.clipper")} sub={t("proc.clipper_sub")} right={<Toggle checked={p.clipper.enabled} onChange={(v) => s("clipper.enabled", v)} label={t("proc.clipper")} />}>
              <div className="paramgrid">
                <Knob label={t("proc.drive")} value={p.clipper.drive_db} min={-6} max={9} step={0.1} format={(v) => db(v)} onChange={(v) => s("clipper.drive_db", v)} />
                <Knob label={t("proc.knee")} value={Math.round(p.clipper.knee * 100)} min={50} max={100} step={1} format={(v) => `${v} %`} onChange={(v) => s("clipper.knee", v / 100)} />
              </div>
              <p className="note">{t("proc.clipper_note")}</p>
              <p className="note">{t("proc.clipper_now")}: <span className="mono" style={{ color: "var(--ion)" }}>{m ? `${(m.clipper_activity * 100).toFixed(2)} %` : "–"}</span></p>
            </Panel>
          )}

          {stage === "bypass" && (
            <Panel title={t("proc.bypass")} right={<Tag kind={byp ? "warn" : "ok"}>{byp ? t("proc.bypassed") : t("proc.active")}</Tag>}>
              <ToggleLine title={t("proc.bypass")} desc={t("proc.bypass_help")} checked={byp} onChange={(v) => s("bypass", v)} />
            </Panel>
          )}
        </div>

        <aside className="rail">
          <Sound draftProc={p} set={(v) => d.set("processing", v)} dirty={d.dirty} />
          <Macros p={p} set={s} />
        </aside>
      </div>
      <ApplyBar draft={d} />
    </>
  );
}
