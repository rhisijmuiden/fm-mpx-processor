import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useMeters } from "../meters";
import { useApp } from "../store";
import type { ModuleId, ModuleMeters } from "../types";
import { MODULES } from "./Modules";
import { fmt } from "./ui";

type Kind = "core" | "mod" | "mpx";
interface Card { kind: "card"; id: string; name?: string; tag: string; to: string; stage?: string; style: Kind; on: boolean; value: string; bar?: number; state?: "ok" | "warn" | "crit" }
interface Group { kind: "group"; id: string; mods: ModuleId[] }
type Item = Card | Group;

const LIVE_KEY = "pilot.chain.active";
const loadActive = () => { try { return localStorage.getItem(LIVE_KEY) === "1"; } catch { return false; } };

/** Live signal chain in four lanes (input, dynamics, stereo & peaks, MPX & out).
 *  Core stages and larger modules are cards, small modules are chips in a group;
 *  every item opens its settings. */
export function Chain() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const { config: c, status } = useApp();
  const m = useMeters();
  const [activeOnly, setActiveOnly] = useState(loadActive);
  if (!c) return null;
  const p = c.processing;
  const mods = p.modules;
  const byp = p.bypass;
  const inp = status?.input;
  const mm: ModuleMeters | undefined = m?.modules;
  const gr = (db: number, max: number) => Math.max(0, Math.min(1, db / max));
  const def = (id: ModuleId) => MODULES.find((d) => d.id === id)!;
  const modOn = (id: ModuleId) => mods[id].enabled && !byp;
  const modVal = (id: ModuleId) => {
    if (!mods[id].enabled) return t("common.off");
    if (byp) return t("common.bypassed");
    if (id === "equalizer") {
      const n = mods.equalizer.bands.filter((b) => b.enabled && (Math.abs(b.gain_db) > 0.01 || b.kind === "low_pass" || b.kind === "high_pass")).length;
      return n ? t("chain.eq_bands", { n }) : t("chain.eq_flat");
    }
    if (id === "true_bass") return `${Math.round(mods.true_bass.freq_hz)} Hz`;
    if (id === "output_filter") return mods.output_filter.highpass_hz >= 10 ? `HP ${Math.round(mods.output_filter.highpass_hz)} Hz` : t("common.on");
    const d = def(id);
    return mm && d.meter ? d.meter(mm) : t("common.on");
  };
  const mod = (id: ModuleId, tag: string): Card => ({
    kind: "card", id, tag, to: "/processing", stage: `modules&m=${id}`, style: "mod", on: modOn(id), value: modVal(id),
    bar: mm && def(id).level ? def(id).level!(mm) : 0,
  });

  const outputs: Card[] = (status?.outputs ?? []).map((o) => ({
    kind: "card", id: `out_${o.name}`, name: t(`output.name.${o.name}`, { defaultValue: o.name }), tag: t("chain.k.outputs"), to: "/outputs", style: "mpx",
    on: o.enabled, state: !o.enabled ? undefined : o.error ? "crit" : o.running ? "ok" : "warn",
    value: !o.enabled ? t("common.off") : o.error ? t("chips.error") : o.running ? t("chips.running") : t("chips.waiting"), bar: o.enabled && o.running ? 1 : 0,
  }));

  const lanes: { id: string; items: Item[] }[] = [
    { id: "in", items: [
      { kind: "card", id: "input", tag: t("chain.k.input"), to: "/input", style: "core", on: true,
        state: inp ? (!inp.connected ? "crit" : inp.source !== "primary" ? "warn" : "ok") : undefined,
        value: inp?.connected ? `${(inp.codec || "?").toUpperCase()} · ${(inp.buffer_ms / 1000).toFixed(1)} s` : t("chain.no_signal"),
        bar: m ? gr(m.input_peak_db[0] + 60, 60) : 0 },
      { kind: "group", id: "repair", mods: ["declipper", "pnr", "delossifier", "noise_gate"] },
      { kind: "group", id: "phase", mods: ["phase_eq", "phase_rotator"] },
      mod("natural_dynamics", t("chain.k.module")),
    ] },
    { id: "dyn", items: [
      { kind: "card", id: "agc", tag: t("chain.k.agc"), to: "/processing", stage: "agc", style: "core", on: p.agc.enabled && !byp,
        value: m ? `${fmt.signed(m.agc_gain_db)} dB` : "–", bar: m ? gr(Math.abs(m.agc_gain_db), p.agc.max_gain_db || 12) : 0 },
      mod("post_agc", t("chain.k.module")),
      mod("equalizer", t("chain.k.tone")),
      mod("true_bass", t("chain.k.bass")),
      { kind: "card", id: "multiband", tag: t("chain.k.multiband"), to: "/processing", stage: "multiband", style: "core", on: p.multiband.enabled && !byp,
        value: m ? `${Math.max(...m.band_gr_db).toFixed(1)} dB` : "–", bar: m ? gr(Math.max(...m.band_gr_db), 12) : 0 },
      mod("mb3", t("chain.k.module")),
      mod("singleband", t("chain.k.module")),
    ] },
    { id: "peaks", items: [
      { kind: "group", id: "stereo", mods: ["stereo_delay", "lr_reverb", "fm_hiss"] },
      mod("bass_clipper", t("chain.k.bass")),
      mod("output_filter", t("chain.k.output")),
      { kind: "card", id: "emphasis", tag: t("chain.k.emphasis"), to: "/processing", stage: "emphasis", style: "core", on: p.emphasis !== "off",
        value: p.emphasis === "off" ? t("common.off") : p.emphasis.replace("us", " µs") },
      { kind: "card", id: "limiter", tag: t("chain.k.limiter"), to: "/processing", stage: "limiter", style: "core", on: p.limiter.enabled && !byp,
        value: m ? `${m.limiter_gr_db.toFixed(1)} dB` : "–", bar: m ? gr(m.limiter_gr_db, 6) : 0 },
      { kind: "card", id: "clipper", tag: t("chain.k.clipper"), to: "/processing", stage: "clipper", style: "core", on: p.clipper.enabled && !byp,
        value: m ? `${(m.clipper_activity * 100).toFixed(1)} %` : "–", bar: m ? gr(m.clipper_activity, 0.2) : 0 },
    ] },
    { id: "mpx", items: [
      { kind: "card", id: "stereo", tag: t("chain.k.stereo"), to: "/stereo", style: "mpx", on: true,
        value: c.stereo.stereo ? `${t("chain.pilot")} ${c.stereo.pilot_pct.toFixed(1)} %` : t("stereo.mono") },
      { kind: "card", id: "bs412", tag: t("chain.k.bs412"), to: "/stereo", style: "mpx", on: c.limits.mpx_power_enabled,
        value: m ? `${fmt.signed(m.bs412_gain_db)} dB` : "–", bar: m ? gr(-m.bs412_gain_db, 6) : 0 },
      { kind: "card", id: "safety", tag: t("chain.k.safety"), to: "/stereo", style: "mpx", on: true, state: m && m.hard_clips > 0 ? "crit" : undefined,
        value: m ? t("chain.clips", { n: m.hard_clips }) : "–", bar: m ? gr(m.deviation_hold_khz, c.limits.max_deviation_khz) : 0 },
      { kind: "card", id: "rds", tag: t("chain.k.rds"), to: "/rds", style: "mpx", on: c.rds.enabled,
        value: c.rds.enabled ? `${c.rds.injection_pct.toFixed(1)} %` : t("common.off") },
      ...outputs,
    ] },
  ];

  const nOn = MODULES.filter((d) => mods[d.id].enabled).length;
  const toggleActive = (v: boolean) => { setActiveOnly(v); try { localStorage.setItem(LIVE_KEY, v ? "1" : "0"); } catch { /* ignore */ } };
  const open = (to: string, stage?: string) => nav(stage ? `${to}?stage=${stage}` : to);

  const visible = (it: Item) => {
    if (!activeOnly) return true;
    if (it.kind === "group") return it.mods.some((id) => mods[id].enabled);
    return it.style !== "mod" || mods[it.id as ModuleId].enabled;
  };

  return (
    <div className="chain2">
      <div className="chain2-bar">
        <div className="seg" role="group" aria-label={t("chain.view")}>
          <button type="button" className={!activeOnly ? "on" : ""} aria-pressed={!activeOnly} onClick={() => toggleActive(false)}>{t("chain.all")}</button>
          <button type="button" className={activeOnly ? "on" : ""} aria-pressed={activeOnly} onClick={() => toggleActive(true)}>{t("chain.active_only")}</button>
        </div>
        <span className="mono">{t("chain.modules_count", { n: nOn, total: MODULES.length })}</span>
      </div>
      {lanes.map((lane, li) => {
        const items = lane.items.filter(visible);
        return (
          <div className="lane" key={lane.id}>
            <div className="lh"><b>{li + 1} · {t(`chain.lane.${lane.id}`)}</b><span>{t(`chain.lane.${lane.id}_sub`)}</span></div>
            <div className="flow">
              {items.map((it, i) => (
                <div className="fi" key={it.id} style={{ flexGrow: it.kind === "group" ? 1.6 : 1 }}>
                  {i > 0 && <span className="w" aria-hidden="true" />}
                  {it.kind === "card" ? (
                    <button type="button" className={`ccard ${it.style} ${it.on ? "on" : "off"}`} onClick={() => open(it.to, it.stage)}>
                      <span className="k">{it.tag}{it.state && <i style={{ background: `var(--${it.state})` }} />}</span>
                      <b>{it.name ?? (it.style === "mod" ? t(`proc.mod.${it.id}.short`, { defaultValue: t(`proc.mod.${it.id}.name`) }) : t(`chain.n.${it.id}`))}</b>
                      <span className="v">{it.value}</span>
                      <span className="b"><span style={{ width: `${(it.on ? it.bar ?? 0 : 0) * 100}%` }} /></span>
                    </button>
                  ) : (
                    <div className="cgroup">
                      <span className="k">{t(`chain.g.${it.id}`)}</span>
                      <div className="mchips">
                        {it.mods.filter((id) => !activeOnly || mods[id].enabled).map((id) => (
                          <button type="button" key={id} className={`mchip ${mods[id].enabled ? "on" : ""}`} onClick={() => open("/processing", `modules&m=${id}`)}
                            title={t(`proc.mod.${id}.desc`)}>
                            {t(`proc.mod.${id}.name`)}
                            {mods[id].enabled && !byp && def(id).meter && mm && <em>{def(id).meter!(mm)}</em>}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        );
      })}
      <div className="chain2-leg">
        <span><i className="core" />{t("chain.leg.core")}</span>
        <span><i className="mod" />{t("chain.leg.on")}</span>
        <span><i className="off" />{t("chain.leg.off")}</span>
        <span><i className="mpx" />MPX</span>
      </div>
    </div>
  );
}
