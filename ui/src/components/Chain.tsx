import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useMeters } from "../meters";
import { useApp } from "../store";
import { modulesOn } from "./Modules";
import { fmt } from "./ui";

interface Node { id: string; name?: string; to: string; stage?: string; on: boolean; value: string; bar?: number; mpx?: boolean; state?: "ok" | "warn" | "crit" }

/** Live signal chain as a grid; each stage opens its settings. */
export function Chain() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const { config: c, status } = useApp();
  const m = useMeters();
  if (!c) return null;
  const p = c.processing;
  const byp = p.bypass;
  const inp = status?.input;
  const gr = (db: number, max: number) => Math.max(0, Math.min(1, db / max));

  const nodes: Node[] = [
    { id: "input", to: "/input", on: true, state: inp ? (!inp.connected ? "crit" : inp.source !== "primary" ? "warn" : "ok") : undefined,
      value: inp?.connected ? `${(inp.codec || "?").toUpperCase()} · ${(inp.buffer_ms / 1000).toFixed(1)} s` : t("chain.no_signal"),
      bar: m ? gr(m.input_peak_db[0] + 60, 60) : 0 },
    { id: "agc", to: "/processing", stage: "agc", on: p.agc.enabled && !byp, value: m ? `${fmt.signed(m.agc_gain_db)} dB` : "–", bar: m ? gr(Math.abs(m.agc_gain_db), p.agc.max_gain_db || 12) : 0 },
    { id: "multiband", to: "/processing", stage: "multiband", on: p.multiband.enabled && !byp, value: m ? `${Math.max(...m.band_gr_db).toFixed(1)} dB` : "–", bar: m ? gr(Math.max(...m.band_gr_db), 12) : 0 },
    { id: "modules", to: "/processing", stage: "modules", on: modulesOn(p.modules) > 0 && !byp, value: t("proc.modules_on", { n: modulesOn(p.modules) }) },
    { id: "emphasis", to: "/processing", stage: "emphasis", on: p.emphasis !== "off", value: p.emphasis === "off" ? t("common.off") : p.emphasis.replace("us", " µs") },
    { id: "limiter", to: "/processing", stage: "limiter", on: p.limiter.enabled && !byp, value: m ? `${m.limiter_gr_db.toFixed(1)} dB` : "–", bar: m ? gr(m.limiter_gr_db, 6) : 0 },
    { id: "clipper", to: "/processing", stage: "clipper", on: p.clipper.enabled && !byp, value: m ? `${(m.clipper_activity * 100).toFixed(1)} %` : "–", bar: m ? gr(m.clipper_activity, 0.2) : 0 },
    { id: "stereo", to: "/stereo", on: true, mpx: true, value: c.stereo.stereo ? `${t("chain.pilot")} ${c.stereo.pilot_pct.toFixed(1)} %` : t("stereo.mono") },
    { id: "bs412", to: "/stereo", on: c.limits.mpx_power_enabled, mpx: true, value: m ? `${fmt.signed(m.bs412_gain_db)} dB` : "–", bar: m ? gr(-m.bs412_gain_db, 6) : 0 },
    { id: "safety", to: "/stereo", on: true, mpx: true, state: m && m.hard_clips > 0 ? "crit" : undefined,
      value: m ? t("chain.clips", { n: m.hard_clips }) : "–", bar: m ? gr(m.deviation_hold_khz, c.limits.max_deviation_khz) : 0 },
    { id: "rds", to: "/rds", on: c.rds.enabled, mpx: true, value: c.rds.enabled ? `${c.rds.injection_pct.toFixed(1)} %` : t("common.off") },
  ];
  for (const o of status?.outputs ?? []) {
    nodes.push({ id: `out_${o.name}`, name: t(`output.name.${o.name}`, { defaultValue: o.name }), to: "/outputs", on: o.enabled, mpx: true,
      state: !o.enabled ? undefined : o.error ? "crit" : o.running ? "ok" : "warn",
      value: !o.enabled ? t("common.off") : o.error ? t("chips.error") : o.running ? t("chips.running") : t("chips.waiting"), bar: o.enabled && o.running ? 1 : 0 });
  }

  return (
    <div className="chaingrid">
      {nodes.map((n, i) => (
        <button type="button" key={n.id} className={`cnode ${n.mpx ? "mpx" : ""} ${n.on ? "" : "off"}`}
          onClick={() => nav(n.stage ? `${n.to}?stage=${n.stage}` : n.to)}>
          <span className="t">
            <span>{String(i + 1).padStart(2, "0")}</span>
            <b>{n.name ?? t(`chain.n.${n.id}`)}</b>
            {n.state && <i style={{ background: `var(--${n.state === "crit" ? "crit" : n.state})` }} />}
          </span>
          <span className="v">{n.on || n.id.startsWith("out_") ? n.value : t("common.bypassed")}</span>
          <span className="b"><span style={{ width: `${(n.on ? n.bar ?? 0 : 0) * 100}%` }} /></span>
        </button>
      ))}
    </div>
  );
}
