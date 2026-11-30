import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useMeters } from "../meters";
import { useApp } from "../store";
import { fmt } from "./ui";

interface Node { id: string; to: string; on: boolean; value: string; bar?: number; cls?: string; state?: "ok" | "off" | "err" }

/** Live signal-chain overview; each stage links to its settings page. */
export function Chain() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const { config: c, status } = useApp();
  const m = useMeters();
  if (!c) return null;
  const p = c.processing;
  const byp = p.bypass;
  const inp = status?.input;
  const outs = status?.outputs ?? [];
  const runningOuts = outs.filter((o) => o.enabled && o.running).length;
  const errOuts = outs.filter((o) => o.enabled && o.error).length;
  const gr = (db: number, max: number) => Math.max(0, Math.min(1, db / max));

  const nodes: Node[] = [
    { id: "input", to: "/input", on: !!inp?.connected, state: inp ? (inp.connected ? "ok" : "err") : "off",
      value: inp?.connected ? `${(inp.codec || "?").toUpperCase()}` : t("chain.no_signal"),
      bar: m ? gr(m.input_peak_db[0] + 60, 60) : 0 },
    { id: "agc", to: "/processing", on: p.agc.enabled && !byp, value: m ? `${fmt.signed(m.agc_gain_db)} dB` : "–", bar: m ? gr(Math.abs(m.agc_gain_db), p.agc.max_gain_db || 12) : 0 },
    { id: "multiband", to: "/processing", on: p.multiband.enabled && !byp, value: m ? `${Math.max(...m.band_gr_db).toFixed(1)} dB` : "–", bar: m ? gr(Math.max(...m.band_gr_db), 12) : 0 },
    { id: "emphasis", to: "/processing", on: p.emphasis !== "off", value: p.emphasis === "off" ? t("common.off") : p.emphasis.replace("us", " µs") },
    { id: "limiter", to: "/processing", on: p.limiter.enabled && !byp, value: m ? `${m.limiter_gr_db.toFixed(1)} dB` : "–", bar: m ? gr(m.limiter_gr_db, 6) : 0 },
    { id: "clipper", to: "/processing", on: p.clipper.enabled && !byp, value: m ? `${(m.clipper_activity * 100).toFixed(1)} %` : "–", bar: m ? gr(m.clipper_activity, 0.2) : 0 },
    { id: "stereo", to: "/stereo", on: true, cls: "mpx", value: c.stereo.stereo ? `${t("stereo.stereo")} · ${c.stereo.pilot_pct.toFixed(1)}%` : t("stereo.mono") },
    { id: "bs412", to: "/stereo", on: c.limits.mpx_power_enabled, cls: "mpx", value: m ? `${fmt.signed(m.mpx_power_dbr, 2)} dBr` : "–", bar: m ? gr(-m.bs412_gain_db, 6) : 0 },
    { id: "safety", to: "/stereo", on: true, cls: "mpx", value: m ? `${m.deviation_hold_khz.toFixed(1)} kHz` : "–", bar: m ? gr(m.deviation_hold_khz, c.limits.max_deviation_khz) : 0 },
    { id: "rds", to: "/rds", on: c.rds.enabled, cls: "mpx", value: c.rds.enabled ? (m?.rds_ps?.trim() || c.rds.ps) : t("common.off") },
    { id: "outputs", to: "/outputs", on: runningOuts > 0, cls: "out", state: errOuts ? "err" : runningOuts ? "ok" : "off",
      value: t("chain.outputs_running", { n: runningOuts }) },
  ];

  return (
    <div className="chain">
      {nodes.map((n, i) => (
        <Fragment key={n.id}>
          {i > 0 && <div className="wire" />}
          <button type="button" className={`node ${n.cls ?? ""} ${n.on ? "" : "byp"}`} onClick={() => nav(n.to)}
            style={{ textAlign: "left", color: "inherit", font: "inherit" }}>
            {n.state && <span className={`st ${n.state === "ok" ? "" : n.state}`} />}
            <div className="k">{t(`chain.k.${n.id}`)}</div>
            <div className="n">{t(`chain.n.${n.id}`)}</div>
            <div className="v">{n.on ? n.value : t("common.bypassed")}</div>
            {n.bar !== undefined && <div className="gr"><span style={{ width: `${(n.on ? n.bar : 0) * 100}%` }} /></div>}
          </button>
        </Fragment>
      ))}
    </div>
  );
}
