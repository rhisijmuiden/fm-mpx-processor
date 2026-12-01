import { useState } from "react";
import { useTranslation } from "react-i18next";
import { post } from "../api";
import { usePresets } from "../presets";
import { useApp } from "../store";
import { Panel } from "./ui";

/** The four things you do during a broadcast, one tap each. */
export function QuickActions() {
  const { t } = useTranslation();
  const { config: c, status, savePatch, toast } = useApp();
  const presets = usePresets();
  const [open, setOpen] = useState<"rt" | "sound" | null>(null);
  const [rt, setRt] = useState("");
  const [busy, setBusy] = useState(false);
  if (!c) return null;
  const inp = status?.input;
  const onBackup = inp?.forced === "backup";

  const sendRt = async () => {
    if (!rt.trim()) return;
    setBusy(true);
    try {
      await post("/api/rds/radiotext", { text: rt.trim() });
      toast(t("qa.rt_sent"));
      setRt("");
      setOpen(null);
    } catch (e) {
      toast((e as Error).message, "err");
    }
    setBusy(false);
  };
  const source = async (s: string) => {
    setBusy(true);
    try {
      await post("/api/input/source", { source: s });
      toast(s === "auto" ? t("qa.back_auto") : t("qa.to_backup_done"));
    } catch (e) {
      toast((e as Error).message, "err");
    }
    setBusy(false);
  };
  const ta = async () => {
    const on = !c.rds.ta;
    if (await savePatch({ rds: { ta: on } })) toast(on ? t("qa.ta_on") : t("qa.ta_off"), on ? "warn" : "ok");
  };

  return (
    <Panel title={t("qa.title")} className="o-qa">
      <div className="qa">
        <button type="button" className={`btn ${open === "rt" ? "on" : ""}`} aria-expanded={open === "rt"} disabled={!c.rds.enabled}
          onClick={() => setOpen(open === "rt" ? null : "rt")}>{t("qa.send_rt")}</button>
        <button type="button" className={`btn ${open === "sound" ? "on" : ""}`} aria-expanded={open === "sound"}
          onClick={() => setOpen(open === "sound" ? null : "sound")}>{t("qa.sound")}</button>
        {onBackup ? (
          <button type="button" className="btn warnb" disabled={busy} onClick={() => source("auto")}>{t("qa.back_main")}</button>
        ) : (
          <button type="button" className="btn" disabled={busy || !c.input.backup_url} title={!c.input.backup_url ? t("qa.no_backup") : undefined}
            onClick={() => source("backup")}>{t("qa.to_backup")}</button>
        )}
        <button type="button" className={`btn ${c.rds.ta ? "warnb" : ""}`} aria-pressed={c.rds.ta} disabled={!c.rds.enabled} onClick={ta}>
          {c.rds.ta ? t("qa.ta_stop") : t("qa.ta")}
        </button>
      </div>
      {open === "rt" && (
        <form className="hstack" style={{ marginTop: 12 }} onSubmit={(e) => { e.preventDefault(); sendRt(); }}>
          <input className="inp" style={{ flex: "1 1 200px" }} value={rt} maxLength={64} autoFocus placeholder={t("qa.rt_placeholder")}
            aria-label={t("qa.send_rt")} onChange={(e) => setRt(e.target.value)} />
          <button type="submit" className="btn sm pri" disabled={busy || !rt.trim()}>{t("qa.send")}</button>
        </form>
      )}
      {open === "sound" && (
        <div className="presetgrid" style={{ marginTop: 12 }}>
          {presets.list.map((p) => (
            <button type="button" key={p.name} className={presets.active === p.name ? "on" : ""} aria-pressed={presets.active === p.name}
              onClick={() => presets.apply(p.name, t("proc.preset_loaded", { name: p.name }))}>
              <b>{p.name}</b><span>{presets.active === p.name ? t("proc.on_air") : t(`proc.pdesc.${p.name}`, { defaultValue: p.description || " " })}</span>
            </button>
          ))}
        </div>
      )}
    </Panel>
  );
}
