import { useState } from "react";
import { useTranslation } from "react-i18next";
import { post } from "../api";
import { RdsLcd } from "../components/meters";
import { ApplyBar, Field, Panel, Seg, Select, Slider, Tag, TextInput, Toggle, ToggleLine } from "../components/ui";
import { useMeters } from "../meters";
import { cutUtf8, PTY_RDS, scrollFrames, utf8Len } from "../rdsdata";
import { useApp, useDraft } from "../store";

export function Rds() {
  const { t } = useTranslation();
  const { status, toast } = useApp();
  const m = useMeters();
  const d = useDraft(["rds"]);
  const [af, setAf] = useState("");
  const [rtNow, setRtNow] = useState("");
  if (!d.draft) return null;
  const r = d.draft.rds;
  const s = (k: string) => (v: unknown) => d.set(`rds.${k}`, v);
  const piOk = /^[0-9A-Fa-f]{4}$/.test(r.pi);

  const addAf = () => {
    const f = parseFloat(af.replace(",", "."));
    if (!(f >= 87.6 && f <= 107.9)) { toast(t("rds.af_range"), "warn"); return; }
    const v = Math.round(f * 10) / 10;
    if (!r.af_mhz.includes(v) && r.af_mhz.length < 25) d.set("rds.af_mhz", [...r.af_mhz, v].sort((a, b) => a - b));
    setAf("");
  };
  const sendRt = async () => {
    try {
      await post("/api/rds/radiotext", { text: rtNow });
      toast(t("rds.rt_sent"));
      setRtNow("");
    } catch (e) { toast((e as Error).message, "err"); }
  };
  const np = status?.input.now_playing ?? "";
  const [artist, title] = np.includes(" - ") ? np.split(" - ", 2) : ["", np];
  const fill = (tpl: string) => tpl.replace("{song}", np).replace("{artist}", artist).replace("{title}", title).replace("{station}", status?.input.station ?? "");
  const preview = fill(r.rt_template);
  const sc = r.ps_scroll;
  const pages = scrollFrames(fill(sc.text), sc.mode);

  return (
    <>
      <Panel title={t("rds.receiver")} sub={t("rds.receiver_sub")} right={<>
        <Tag kind={r.enabled ? "ok" : ""}>{r.enabled ? "RDS" : t("common.off")}</Tag>{r.rds2.enabled && <Tag kind="plasma">RDS2</Tag>}
        <Toggle checked={r.enabled} onChange={s("enabled")} label="RDS" /></>}>
        <RdsLcd ps={r.enabled ? (m?.rds_ps ?? r.ps) : ""} lps={r.enabled ? (m?.rds_lps ?? r.lps) : ""} rt={r.enabled ? (m?.rds_rt ?? r.rt) : t("rds.disabled")}
          meta={[["PI", r.pi.toUpperCase()], ["PTY", `${r.pty} ${PTY_RDS[r.pty]}`], ["TP", r.tp ? t("common.on") : t("common.off")],
            ["TA", r.ta ? t("common.on") : t("common.off")], ["M/S", r.ms ? t("rds.music") : t("rds.speech")], ["AF", r.af_mhz.length ? r.af_mhz.map((f) => f.toFixed(1)).join(" ") : "–"]]} />
      </Panel>

      <div className="row c2">
        <div className="stack">
        <Panel title={t("rds.identity")}>
          <div className="fgrid">
            <Field label="PS (8)" help={t("rds.ps_help")}>
              <TextInput value={r.ps} maxLength={8} onChange={s("ps")} style={{ letterSpacing: ".2em" }} />
            </Field>
            <Field full label={t("rds.lps")} help={`${t("rds.lps_bytes", { n: utf8Len(r.lps) })} · ${t("rds.lps_help")}`}>
              <TextInput value={r.lps} onChange={(v) => d.set("rds.lps", cutUtf8(v, 32))} placeholder={r.ps} />
            </Field>
            <Field label="PI" help={piOk ? t("rds.pi_help") : <span className="err">{t("rds.pi_bad")}</span>}>
              <TextInput value={r.pi} maxLength={4} onChange={(v) => d.set("rds.pi", v.toUpperCase())} />
            </Field>
            <Field label="PTY" full>
              <Select value={r.pty} onChange={s("pty")} options={PTY_RDS.map((n, i) => ({ value: i, label: `${i} · ${n}` }))} />
            </Field>
          </div>
          <ToggleLine title="TP" desc={t("rds.tp")} checked={r.tp} onChange={s("tp")} />
          <ToggleLine title="TA" desc={t("rds.ta")} checked={r.ta} onChange={s("ta")} />
          <ToggleLine title="M/S" desc={t("rds.ms")} checked={r.ms} onChange={s("ms")} />
          <ToggleLine title="CT" desc={t("rds.ct")} checked={r.ct} onChange={s("ct")} />
          <div className="fld" style={{ marginTop: 10 }}>
            <label>{t("rds.af")}</label>
            <div className="af">
              {r.af_mhz.map((f) => (
                <span key={f}>{f.toFixed(1)}<button type="button" aria-label={t("common.delete")} onClick={() => d.set("rds.af_mhz", r.af_mhz.filter((x) => x !== f))}>×</button></span>
              ))}
              <input className="inp" placeholder="98.4" value={af} inputMode="decimal" onChange={(e) => setAf(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addAf()} />
              <button className="btn sm ghost" type="button" onClick={addAf}>{t("rds.af_add")}</button>
            </div>
            <span className="help">{t("rds.af_help")}</span>
          </div>
        </Panel>

        <Panel title={t("rds.ps_scroll")} right={<Tag kind={sc.enabled ? "warn" : ""}>{sc.enabled ? t("common.on") : t("common.off")}</Tag>}>
          <ToggleLine title={t("rds.ps_scroll_on")} desc={t("rds.ps_scroll_desc")} checked={sc.enabled} onChange={s("ps_scroll.enabled")} />
          <div className="warnbox" role="note">{t("rds.ps_scroll_warn")}</div>
          <Field label={t("rds.ps_scroll_text")} help={`${[...sc.text].length}/128 · ${t("rds.ps_scroll_text_help")}`}>
            <TextInput value={sc.text} maxLength={128} onChange={s("ps_scroll.text")} disabled={!sc.enabled} />
          </Field>
          <div className="fld" style={{ marginTop: 10 }}>
            <label>{t("rds.ps_mode")}</label>
            <Seg value={sc.mode} onChange={s("ps_scroll.mode")} options={[{ value: "word", label: t("rds.ps_mode_word") }, { value: "char", label: t("rds.ps_mode_char") }]} />
            <span className="help">{t("rds.ps_mode_help")}</span>
          </div>
          <Slider wide label={t("rds.ps_step")} value={sc.step_ms / 1000} min={0.5} max={10} step={0.5} unit="s" onChange={(v) => d.set("rds.ps_scroll.step_ms", Math.round(v * 1000))} disabled={!sc.enabled} />
          <Slider wide label={t("rds.ps_hold")} value={sc.hold_s} min={0} max={60} step={1} unit="s" onChange={s("ps_scroll.hold_s")} disabled={!sc.enabled} />
          <p className="note" style={{ margin: "4px 0 0" }}>{t("rds.ps_hold_help")}</p>
          {sc.enabled && pages.length > 0 && (
            <div className="fld" style={{ marginTop: 10 }}>
              <label>{t("rds.ps_pages")} ({pages.length})</label>
              <div className="pspages">{pages.slice(0, 40).map((p, i) => <span key={i}>{p}</span>)}{pages.length > 40 && <span>…</span>}</div>
            </div>
          )}
        </Panel>
        </div>

        <div className="stack">
          <Panel title="RadioText" right={<Tag kind="ion">{r.dynamic_rt ? t("rds.dynamic") : t("rds.static")}</Tag>}>
            <Field label={t("rds.rt_static")} help={`${r.rt.length}/64 · ${t("rds.rt_static_help")}`}>
              <TextInput value={r.rt} maxLength={64} onChange={s("rt")} />
            </Field>
            <ToggleLine title={t("rds.dynamic_rt")} desc={t("rds.dynamic_help")} checked={r.dynamic_rt} onChange={s("dynamic_rt")} />
            <Field label={t("rds.template")} help={t("rds.template_help")}>
              <TextInput value={r.rt_template} onChange={s("rt_template")} disabled={!r.dynamic_rt} />
            </Field>
            {r.dynamic_rt && np && <p className="note">{t("rds.preview")}: <span className="mono" style={{ color: "var(--ion)" }}>{preview.slice(0, 64)}</span></p>}
            <div className="fld" style={{ marginTop: 12 }}>
              <label>{t("rds.rt_now")}</label>
              <div className="hstack">
                <input className="inp" style={{ flex: 1 }} maxLength={64} value={rtNow} onChange={(e) => setRtNow(e.target.value)} onKeyDown={(e) => e.key === "Enter" && rtNow && sendRt()} />
                <button className="btn sm" type="button" disabled={!rtNow} onClick={sendRt}>{t("rds.send")}</button>
              </div>
              <span className="help">{t("rds.rt_now_help")}</span>
            </div>
          </Panel>
          <Panel title={t("rds.injection")}>
            <Slider wide label="RDS 57 kHz" value={r.injection_pct} min={1} max={10} step={0.1} unit="%" onChange={s("injection_pct")} />
            <ToggleLine title="RDS2" desc={t("rds.rds2_help")} checked={r.rds2.enabled} onChange={s("rds2.enabled")} />
            <Slider wide label={t("rds.rds2_streams")} value={r.rds2.streams} min={1} max={3} step={1} onChange={s("rds2.streams")} disabled={!r.rds2.enabled} />
            <Slider wide label={t("rds.rds2_injection")} value={r.rds2.injection_pct} min={0.5} max={5} step={0.1} unit="%" onChange={s("rds2.injection_pct")} disabled={!r.rds2.enabled} />
          </Panel>
        </div>
      </div>
      <ApplyBar draft={d} />
    </>
  );
}
