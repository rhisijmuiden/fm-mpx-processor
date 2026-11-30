import { useTranslation } from "react-i18next";
import { post } from "../api";
import { Chain } from "../components/Chain";
import { Gauge, LufsPlot, RdsLcd, Spectrum, VMeter } from "../components/meters";
import { Panel, Tag, fmt } from "../components/ui";
import { usePoll, useTick } from "../hooks";
import { useMeters } from "../meters";
import { PTY_RDS } from "../rdsdata";
import { useApp } from "../store";

export function Dashboard() {
  const { t } = useTranslation();
  const { config: c, status, toast } = useApp();
  const m = useMeters();
  const spec = usePoll<{ db: number[]; max_hz: number }>("/api/spectrum?bins=768", 250);
  const tick = useTick(500);
  if (!c) return null;
  const maxDev = c.limits.max_deviation_khz;
  const devFrac = (m?.deviation_hold_khz ?? 0) / 100;
  const pwr = m?.mpx_power_dbr ?? -9;
  const pwrLim = c.limits.mpx_power_dbr;
  const devState = !m ? "" : m.deviation_hold_khz > maxDev - 0.2 ? "warn" : "ok";
  const pwrState = !m ? "" : pwr > pwrLim - 0.1 ? "warn" : "ok";
  const resetLufs = () => post("/api/meters/reset-loudness").then(() => toast(t("dash.lufs_reset")));

  return (
    <>
      <Panel title={t("dash.chain")} sub={t("dash.chain_sub")}
        right={<><Tag kind="ok">192 kHz MPX</Tag>{m && <Tag kind={m.dsp_load > 0.8 ? "warn" : "ion"}>DSP {(m.dsp_load * 100).toFixed(0)} %</Tag>}</>}>
        <Chain />
      </Panel>

      <div className="row c4">
        <Panel title={t("dash.deviation")} right={<Tag kind={devState as "ok"}>{devState === "warn" ? t("dash.at_limit") : t("dash.within")}</Tag>}>
          <div className="gauge">
            <Gauge frac={devFrac} limitFrac={maxDev / 100} />
            <div className="read"><b>{m ? m.deviation_hold_khz.toFixed(1) : "–"}</b><small>kHz · {t("dash.limit")} {maxDev}</small></div>
          </div>
        </Panel>
        <Panel title={t("dash.mpx_power")} right={<Tag kind="ion">ITU-R BS.412</Tag>}>
          <div className="gauge">
            <Gauge frac={(pwr + 9) / 15} limitFrac={(pwrLim + 9) / 15} color="#9D7BFF" />
            <div className="read"><b className={pwrState === "warn" ? "warnc" : ""}>{m ? fmt.signed(pwr, 2) : "–"}</b><small>dBr · {t("dash.limit")} {fmt.signed(pwrLim)}</small></div>
          </div>
        </Panel>
        <Panel title={t("dash.loudness")} right={<button className="btn sm ghost" onClick={resetLufs}>{t("dash.reset")}</button>}>
          <div className="bigread">
            <div className="br"><div className="k">{t("dash.momentary")}</div><div className="v">{fmt.lufs(m?.output_loudness.momentary)}<small>LUFS</small></div></div>
            <div className="br"><div className="k">{t("dash.short_term")}</div><div className="v">{fmt.lufs(m?.output_loudness.short_term)}<small>LUFS</small></div></div>
          </div>
          <div className="bigread" style={{ marginTop: 10 }}>
            <div className="br"><div className="k">{t("dash.integrated")}</div><div className="v">{fmt.lufs(m?.output_loudness.integrated)}<small>LUFS</small></div>
              <div className="t">{t("dash.input_lufs")}: {fmt.lufs(m?.input_loudness.short_term)} LUFS</div></div>
          </div>
        </Panel>
        <Panel title={t("dash.safety")} right={<Tag kind={m && m.hard_clips > 0 ? "crit" : "ok"}>{m && m.hard_clips > 0 ? t("dash.check") : "OK"}</Tag>}>
          <div className="bigread">
            <div className="br"><div className="k">{t("dash.bs412_gain")}</div><div className="v" style={{ fontSize: 24 }}>{m ? fmt.signed(m.bs412_gain_db) : "–"}<small>dB</small></div></div>
            <div className="br"><div className="k">{t("dash.composite")}</div><div className="v" style={{ fontSize: 24 }}>{m ? fmt.signed(m.composite_limiter_db) : "–"}<small>dB</small></div></div>
          </div>
          <div className="bigread" style={{ marginTop: 10 }}>
            <div className="br"><div className="k">{t("dash.hard_clips")}</div><div className={`v ${m && m.hard_clips > 0 ? "err" : "okc"}`} style={{ fontSize: 24 }}>{m?.hard_clips ?? "–"}</div><div className="t">{t("dash.hard_clips_sub")}</div></div>
          </div>
        </Panel>
      </div>

      <div className="row dash-a">
        <Panel title={t("dash.spectrum")} sub="0 – 80 kHz · dB"
          right={<div className="legend"><span><i style={{ background: "var(--ion)" }} />L+R</span><span><i style={{ background: "#fff" }} />{t("dash.pilot")} 19k</span><span><i style={{ background: "var(--right)" }} />L−R 38k</span><span><i style={{ background: "var(--plasma)" }} />RDS 57k</span></div>}>
          <Spectrum db={spec?.db ?? null} maxKhz={(spec?.max_hz ?? 96000) / 1000} />
          <div className="row c4" style={{ marginTop: 14, gap: 12 }}>
            <div className="br"><div className="k">{t("dash.pilot")}</div><div className="v" style={{ fontSize: 22 }}>{c.stereo.stereo ? c.stereo.pilot_pct.toFixed(1) : "0.0"}<small>%</small></div><div className="t">{m ? m.pilot_khz.toFixed(2) : "–"} kHz</div></div>
            <div className="br"><div className="k">RDS</div><div className="v" style={{ fontSize: 22 }}>{c.rds.enabled ? c.rds.injection_pct.toFixed(1) : "0.0"}<small>%</small></div><div className="t">{m ? m.rds_khz.toFixed(2) : "–"} kHz</div></div>
            <div className="br"><div className="k">{t("dash.agc")}</div><div className="v" style={{ fontSize: 22 }}>{m ? fmt.signed(m.agc_gain_db) : "–"}<small>dB</small></div><div className="t">{m?.agc_gated ? t("dash.gated") : t("dash.active")}</div></div>
            <div className="br"><div className="k">{t("dash.buffer")}</div><div className="v" style={{ fontSize: 22 }}>{status ? (status.input.buffer_ms / 1000).toFixed(2) : "–"}<small>s</small></div><div className="t">{status ? `${fmt.signed(status.input.drift_ppm, 0)} ppm` : ""}</div></div>
          </div>
        </Panel>
        <Panel title={t("dash.levels")} sub="dBFS">
          <div className="vu">
            <VMeter label={t("dash.in") + " L"} kind="l" value={m?.input_peak_db[0] ?? -99} text={fmt.db(m?.input_peak_db[0])} />
            <VMeter label={t("dash.in") + " R"} kind="r" value={m?.input_peak_db[1] ?? -99} text={fmt.db(m?.input_peak_db[1])} />
            <VMeter label="AGC" kind="gr" value={m ? Math.max(0, -m.agc_gain_db) : 0} min={0} max={12} text={m ? fmt.signed(m.agc_gain_db) : "–"} />
            <VMeter label="LIM" kind="gr" value={m?.limiter_gr_db ?? 0} min={0} max={12} text={m ? m.limiter_gr_db.toFixed(1) : "–"} />
            <VMeter label={t("dash.out") + " L"} kind="l" value={m?.output_peak_db[0] ?? -99} text={fmt.db(m?.output_peak_db[0])} />
            <VMeter label={t("dash.out") + " R"} kind="r" value={m?.output_peak_db[1] ?? -99} text={fmt.db(m?.output_peak_db[1])} />
          </div>
          <div className="ph" style={{ margin: "16px 0 8px" }}>
            <h3>{t("dash.history")}</h3><span className="sub">{t("dash.last_60")}</span>
            <div className="r legend"><span><i style={{ background: "var(--ion)" }} />M</span><span><i style={{ background: "var(--plasma)" }} />S</span></div>
          </div>
          <LufsPlot tick={tick} />
        </Panel>
      </div>

      <Panel title={t("dash.now_on_air")} right={<>{c.rds.rds2.enabled && <Tag kind="plasma">RDS2</Tag>}{status?.input.now_playing && <Tag>{status.input.station || t("dash.stream")}</Tag>}</>}>
        <RdsLcd ps={c.rds.enabled ? (m?.rds_ps ?? c.rds.ps) : ""} rt={c.rds.enabled ? (m?.rds_rt ?? "") : t("rds.disabled")}
          meta={[["PI", c.rds.pi], ["PTY", `${c.rds.pty} ${PTY_RDS[c.rds.pty] ?? ""}`], ["TP", c.rds.tp ? t("common.on") : t("common.off")],
            ["TA", c.rds.ta ? t("common.on") : t("common.off")], ["AF", String(c.rds.af_mhz.length)], ["CT", c.rds.ct ? t("common.on") : t("common.off")]]} />
      </Panel>
    </>
  );
}
