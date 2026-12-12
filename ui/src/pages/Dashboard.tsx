import { useTranslation } from "react-i18next";
import { post } from "../api";
import { Chain } from "../components/Chain";
import { LufsPlot, Spectrum } from "../components/meters";
import { QuickActions } from "../components/QuickActions";
import { Panel, Tag, fmt } from "../components/ui";
import { usePoll, useTick } from "../hooks";
import { useMeters } from "../meters";
import { usePresets } from "../presets";
import { PTY_RDS } from "../rdsdata";
import { useHealth } from "../status";
import { useApp } from "../store";

/** Vertical bars: input L/R, gain reduction per stage, output L/R. */
function MeterBridge() {
  const { t } = useTranslation();
  const m = useMeters();
  const { config } = useApp();
  const mods = config?.processing.modules;
  const mm = m?.modules;
  const on = (id: keyof NonNullable<typeof mods>) => !!mods?.[id].enabled;
  const lvl = (db: number | undefined) => Math.max(0, Math.min(100, (((db ?? -99) + 60) / 60) * 100));
  const red = (db: number | undefined, max = 12) => Math.max(0, Math.min(100, ((db ?? 0) / max) * 100));
  type Col = { k: string; kind: "l" | "r" | "gr" | "mod"; h: number; title: string };
  const modCol = (show: boolean, k: string, id: string, v: number, max = 12): Col[] =>
    show ? [{ k, kind: "mod", h: red(v, max), title: `${t(`proc.mod.${id}.name`)} ${v.toFixed(1)} dB` }] : [];
  const cols: Col[] = [
    { k: "L", kind: "l", h: lvl(m?.input_peak_db[0]), title: `${t("dash.in")} L ${fmt.db(m?.input_peak_db[0])} dBFS` },
    { k: "R", kind: "r", h: lvl(m?.input_peak_db[1]), title: `${t("dash.in")} R ${fmt.db(m?.input_peak_db[1])} dBFS` },
    ...modCol(on("noise_gate"), "GATE", "noise_gate", -(mm?.gate_db ?? 0), 20),
    ...modCol(on("natural_dynamics"), "ND", "natural_dynamics", mm?.dynamics_db ?? 0, 6),
    { k: "AGC", kind: "gr", h: red(m ? Math.abs(m.agc_gain_db) : 0), title: `AGC ${m ? fmt.signed(m.agc_gain_db) : "–"} dB` },
    ...modCol(on("post_agc"), "PAC", "post_agc", mm?.post_agc_gr_db ?? 0),
    ...[0, 1, 2, 3, 4].map((i) => ({ k: `B${i + 1}`, kind: "gr" as const, h: red(m?.band_gr_db[i]), title: `${t("proc.band")} ${i + 1} ${(m?.band_gr_db[i] ?? 0).toFixed(1)} dB` })),
    ...modCol(on("mb3"), "MB3", "mb3", mm ? Math.max(...mm.mb3_gr_db) : 0),
    ...modCol(on("singleband"), "SB", "singleband", mm?.singleband_gr_db ?? 0),
    { k: "LIM", kind: "gr", h: red(m?.limiter_gr_db, 6), title: `${t("proc.limiter")} ${(m?.limiter_gr_db ?? 0).toFixed(1)} dB` },
    { k: "L", kind: "l", h: lvl(m?.output_peak_db[0]), title: `${t("dash.out")} L ${fmt.db(m?.output_peak_db[0])} dBFS` },
    { k: "R", kind: "r", h: lvl(m?.output_peak_db[1]), title: `${t("dash.out")} R ${fmt.db(m?.output_peak_db[1])} dBFS` },
  ];
  return (
    <>
      <div className="bridge" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))` }}>
        {cols.map((c, i) => (
          <div className="c" key={i} title={c.title}>
            <div className="tr"><span className={c.kind === "gr" ? "gr" : c.kind === "mod" ? "gr mod" : `lvl ${c.kind === "r" ? "r" : ""}`} style={{ height: `${c.h}%` }} /></div>
            <em>{c.k}</em>
          </div>
        ))}
      </div>
      <div className="bridge-sc"><span>{t("dash.level_in")}</span><span>{t("dash.reduction")}</span><span>{t("dash.level_out")}</span></div>
    </>
  );
}

function Notices() {
  const { t } = useTranslation();
  const { notices } = useHealth();
  return (
    <Panel title={t("dash.notices")} className="o-notices">
      <div className="notices">
        {notices.map((n, i) => (
          <div className="n" key={i}>
            <i style={{ background: n.dot ? `var(--${n.dot})` : "var(--text3)" }} />
            <div style={{ minWidth: 0 }}><b>{n.title}</b>{n.sub && <span>{n.sub}</span>}</div>
          </div>
        ))}
        {!notices.length && <div className="empty">{t("common.loading")}</div>}
      </div>
    </Panel>
  );
}

export function Dashboard() {
  const { t } = useTranslation();
  const { config: c, status, toast } = useApp();
  const m = useMeters();
  const presets = usePresets();
  const spec = usePoll<{ db: number[]; max_hz: number }>("/api/spectrum?bins=768", 250);
  const tick = useTick(1000);
  if (!c) return null;
  const resetLufs = () => post("/api/meters/reset-loudness").then(() => toast(t("dash.lufs_reset")));
  const np = status?.input.now_playing;

  return (
    <div className="dash2">
      <Panel className="o-chain chainwide" title={t("dash.chain")} sub={t("dash.chain_sub")}
        right={<span className="mono" style={{ fontSize: 11, color: "var(--text3)" }}>
          {t("dash.preset")} <b style={{ color: "var(--text)", fontWeight: 500 }}>{presets.active ?? t("dash.custom")}</b>
          {m && <> · DSP {(m.dsp_load * 100).toFixed(0)} %</>}
        </span>}>
        <Chain />
      </Panel>

      <div className="colL">
        <Panel className="o-spec" title={t("dash.spectrum")} sub="0 – 80 kHz"
          right={<div className="legend">
            <span><i style={{ background: "var(--ion)" }} />L+R</span>
            <span><i style={{ background: "#fff" }} />{t("dash.pilot")} <b className="mono">{c.stereo.stereo ? c.stereo.pilot_pct.toFixed(1) : "0.0"} %</b></span>
            <span><i style={{ background: "var(--right)" }} />L−R 38k</span>
            <span><i style={{ background: "var(--plasma)" }} />RDS <b className="mono">{c.rds.enabled ? c.rds.injection_pct.toFixed(1) : "0.0"} %</b></span>
          </div>}>
          <Spectrum db={spec?.db ?? null} maxKhz={(spec?.max_hz ?? 96000) / 1000} />
        </Panel>

        <Panel className="o-loud" title={t("dash.loudness_10")}
          right={<>
            <span className="mono" style={{ fontSize: 12, color: "var(--text3)" }}>
              {t("dash.integrated").toLowerCase()} <b style={{ color: "var(--text)", fontWeight: 500 }}>{fmt.lufs(m?.output_loudness.integrated)} LUFS</b> · {t("dash.input_lufs").toLowerCase()} {fmt.lufs(m?.input_loudness.short_term)}
            </span>
            <button className="btn sm ghost" onClick={resetLufs}>{t("dash.reset")}</button>
          </>}>
          <LufsPlot tick={tick} target={c.processing.agc.target_db} long />
        </Panel>
      </div>

      <div className="colR">
        <Panel className="o-bridge" title={t("dash.bridge")}>
          <MeterBridge />
        </Panel>

        <section className="lcd o-lcd">
          <div className="ph" style={{ marginBottom: 8 }}><h3>{t("dash.radio_shows")}</h3>{c.rds.rds2.enabled && <span className="r"><Tag kind="plasma">RDS2</Tag></span>}</div>
          <div className="ps">{c.rds.enabled ? (m?.rds_ps ?? c.rds.ps).padEnd(8, " ").slice(0, 8) : "        "}</div>
          <div className="rt">{c.rds.enabled ? (m?.rds_rt || np || " ") : t("rds.disabled")}</div>
          <div className="meta">
            {([["PI", c.rds.pi], ["PTY", `${c.rds.pty} ${PTY_RDS[c.rds.pty] ?? ""}`], ["TP", c.rds.tp ? t("common.on") : t("common.off")],
              ["TA", c.rds.ta ? t("common.on") : t("common.off")], ["AF", String(c.rds.af_mhz.length)]] as const).map(([k, v]) => (
              <span key={k}>{k} <b>{v}</b></span>
            ))}
          </div>
        </section>

        <QuickActions />
        <Notices />
      </div>
    </div>
  );
}
