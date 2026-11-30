import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useApp } from "../store";
import { Logo } from "./icons";
import { Kv, Tag, fmt } from "./ui";

export function InfoDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { info, status } = useApp();
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="scrim" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="info-title" onClick={(e) => e.stopPropagation()}>
        <div className="mh">
          <Logo size={52} />
          <div><h2 id="info-title">PILOT</h2><span>{t("info.tagline")}</span></div>
          <button className="x" type="button" aria-label={t("common.close")} onClick={onClose}>×</button>
        </div>
        <div className="vrow">
          <Tag kind="ion">v{info?.version}</Tag>
          <Tag kind={info?.channel === "production" ? "ok" : "warn"}>{info ? t(`channel.${info.channel}`, { defaultValue: info.channel }) : ""}</Tag>
          <Tag>{info?.git}</Tag>
        </div>
        <Kv rows={[
          [t("info.version"), info?.version ?? "–"],
          [t("info.build"), info?.git ?? "–"],
          [t("info.channel"), info ? t(`channel.${info.channel}`, { defaultValue: info.channel }) : "–"],
          [t("info.host"), info?.host || "–"],
          [t("info.uptime"), status ? fmt.duration(status.engine.uptime_s) : "–"],
          [t("info.clock"), status ? (status.engine.hardware_clock ? t("info.clock_hw") : t("info.clock_sys")) : "–"],
          [t("info.realtime"), status ? (status.engine.realtime_priority ? t("common.yes") : t("common.no")) : "–"],
        ]} />
        <div className="upd" style={{ marginTop: 18, borderColor: "var(--line2)", background: "rgba(92,225,255,.04)" }}>
          <div className="tx">
            <b>{t("info.updates")}</b>
            <div className="note">{t("info.updates_soon")}</div>
          </div>
          <button className="btn sm" type="button" disabled>{t("info.check")}</button>
        </div>
        <p className="note" style={{ marginTop: 16 }}>
          <a href="https://github.com/rhisijmuiden/fm-mpx-processor" target="_blank" rel="noreferrer">github.com/rhisijmuiden/fm-mpx-processor</a>
        </p>
      </div>
    </div>
  );
}
