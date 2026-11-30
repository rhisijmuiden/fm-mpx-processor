import { useTranslation } from "react-i18next";
import { HBar } from "../components/meters";
import { ApplyBar, Kv, Panel, Seg, Slider, Tag, ToggleLine, fmt } from "../components/ui";
import { useMeters } from "../meters";
import { useDraft } from "../store";

export function Stereo() {
  const { t } = useTranslation();
  const m = useMeters();
  const d = useDraft(["stereo", "limits"]);
  if (!d.draft) return null;
  const { stereo: st, limits: l } = d.draft;
  const pilotKhz = (st.pilot_pct / 100) * 75;

  return (
    <>
      <div className="row c2">
        <Panel title={t("stereo.encoder")} right={<Tag kind="ok">{st.stereo ? t("stereo.stereo") : t("stereo.mono")}</Tag>}>
          <div className="tline">
            <div className="tx"><b>{t("stereo.mode")}</b><span>{t("stereo.mode_help")}</span></div>
            <Seg value={st.stereo} onChange={(v) => d.set("stereo.stereo", v)} options={[{ value: true, label: t("stereo.stereo") }, { value: false, label: t("stereo.mono") }]} />
          </div>
          <Slider wide label={t("stereo.pilot_level")} value={st.pilot_pct} min={6} max={12} step={0.1} unit="%" onChange={(v) => d.set("stereo.pilot_pct", v)} disabled={!st.stereo} />
          <Slider wide label={t("stereo.pilot_phase")} value={st.pilot_phase_deg} min={-180} max={180} step={0.1} unit="°" onChange={(v) => d.set("stereo.pilot_phase_deg", v)} disabled={!st.stereo} />
          <Kv rows={[
            [t("stereo.pilot_dev"), `${pilotKhz.toFixed(2)} kHz`],
            [t("stereo.lowpass"), "15 kHz · ≥ 60 dB @ 19 kHz"],
            [t("stereo.subcarrier"), "38 kHz (2 × 19 kHz)"],
          ]} />
        </Panel>

        <Panel title={t("stereo.limits")} right={<Tag kind="warn">{t("stereo.hard_limits")}</Tag>}>
          <Slider wide label={t("stereo.max_dev")} value={l.max_deviation_khz} min={40} max={75} step={0.5} unit="kHz" onChange={(v) => d.set("limits.max_deviation_khz", v)} />
          <Slider wide label={t("stereo.mpx_power")} value={l.mpx_power_dbr} min={-6} max={3} step={0.1} format={(v) => `${fmt.signed(v)} dBr`} onChange={(v) => d.set("limits.mpx_power_dbr", v)} />
          <ToggleLine title={t("stereo.bs412")} desc={t("stereo.bs412_help")} checked={l.mpx_power_enabled} onChange={(v) => d.set("limits.mpx_power_enabled", v)} />
          <p className="note">{t("stereo.limits_note")}</p>
        </Panel>
      </div>

      <Panel title={t("stereo.deviation_live")} sub="kHz" right={m && <Tag kind={m.hard_clips ? "crit" : "ok"}>{t("dash.hard_clips")}: {m.hard_clips}</Tag>}>
        <HBar value={m?.deviation_khz ?? 0} peak={m?.deviation_hold_khz} min={0} max={100} limit={l.max_deviation_khz} scale={[0, 25, 50, 75, 100]} />
        <p className="note" style={{ marginTop: 8 }}>{t("stereo.peak_hold")}: <span className="mono">{m ? m.deviation_hold_khz.toFixed(1) : "–"} kHz</span> · {t("stereo.pilot")}: <span className="mono">{m ? m.pilot_khz.toFixed(2) : "–"} kHz</span> · RDS: <span className="mono">{m ? m.rds_khz.toFixed(2) : "–"} kHz</span> · {t("dash.composite")}: <span className="mono">{m ? fmt.signed(m.composite_limiter_db) : "–"} dB</span></p>
        <div className="ph" style={{ margin: "18px 0 0" }}><h3>{t("stereo.power_live")}</h3><span className="sub">dBr</span></div>
        <HBar value={m?.mpx_power_dbr ?? -9} min={-9} max={6} limit={l.mpx_power_dbr} scale={[-9, -6, -3, 0, 3, 6]} />
        <p className="note" style={{ marginTop: 8 }}>{t("dash.bs412_gain")}: <span className="mono">{m ? fmt.signed(m.bs412_gain_db) : "–"} dB</span></p>
      </Panel>
      <ApplyBar draft={d} />
    </>
  );
}
