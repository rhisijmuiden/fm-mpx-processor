// Derived health per page (status lights in the menu) and the notice list on
// the dashboard. Everything here comes from /api/status, the config and the meters.
import { useTranslation } from "react-i18next";
import { useMeters } from "./meters";
import { useApp } from "./store";

export type Health = "ok" | "warn" | "crit" | "";

export interface PageState { dot: Health; meta: string }
export interface Notice { dot: Health; title: string; sub: string }

export function useHealth() {
  const { t } = useTranslation();
  const { config: c, status, info } = useApp();
  const m = useMeters();
  const pages: Record<string, PageState> = {};
  const notices: Notice[] = [];
  if (!c) return { pages, notices };

  const inp = status?.input;
  const outs = (status?.outputs ?? []).filter((o) => o.enabled);
  const running = outs.filter((o) => o.running && !o.error).length;
  const errOuts = outs.filter((o) => o.error);
  const nearDev = !!m && m.deviation_hold_khz > c.limits.max_deviation_khz - 0.2;

  pages.dashboard = { dot: "", meta: "" };
  pages.input = {
    dot: !inp ? "" : !inp.connected ? "crit" : inp.source !== "primary" ? "warn" : "ok",
    meta: inp?.connected ? inp.codec.toUpperCase() : t("chips.offline"),
  };
  pages.processing = { dot: c.processing.bypass ? "warn" : "ok", meta: c.processing.bypass ? t("proc.bypassed") : "" };
  pages.stereo = { dot: nearDev ? "warn" : "ok", meta: `${c.limits.max_deviation_khz} kHz` };
  pages.rds = { dot: c.rds.enabled ? "ok" : "", meta: c.rds.enabled ? (m?.rds_ps?.trim() || c.rds.ps.trim()) : t("common.off") };
  pages.outputs = {
    dot: errOuts.length ? "crit" : running ? "ok" : "warn",
    meta: t("nav.n_active", { n: running }),
  };
  pages.activity = { dot: "", meta: "" };
  pages.account = { dot: "", meta: "" };

  // Notices, most important first.
  if (inp && !inp.connected) notices.push({ dot: "crit", title: t("notice.no_input"), sub: inp.last_error || inp.url || "" });
  errOuts.forEach((o) => notices.push({ dot: "crit", title: t("notice.output_error", { name: t(`output.name.${o.name}`, { defaultValue: o.name }) }), sub: o.error }));
  if (m && m.hard_clips > 0) notices.push({ dot: "crit", title: t("notice.hard_clips", { n: m.hard_clips }), sub: t("notice.hard_clips_sub") });
  if (inp?.forced) notices.push({ dot: "warn", title: t("notice.forced", { source: t(`input.source.${inp.forced}`, { defaultValue: inp.forced }) }), sub: t("notice.forced_sub") });
  else if (inp?.connected && (inp.source === "backup" || inp.source === "file")) notices.push({ dot: "warn", title: t("notice.on_fallback", { source: t(`input.source.${inp.source}`, { defaultValue: inp.source }) }), sub: t("notice.on_fallback_sub") });
  if (!c.input.backup_url) notices.push({ dot: "warn", title: t("notice.no_backup"), sub: t("notice.no_backup_sub") });
  if (c.processing.bypass) notices.push({ dot: "warn", title: t("notice.bypass"), sub: t("notice.bypass_sub") });
  if (!outs.length) notices.push({ dot: "warn", title: t("notice.no_outputs"), sub: t("notice.no_outputs_sub") });
  if (c.rds.ta) notices.push({ dot: "warn", title: t("notice.ta_on"), sub: t("notice.ta_on_sub") });
  if (status?.engine.buffering) notices.push({ dot: "warn", title: t("notice.buffering"), sub: "" });
  if (info && info.channel !== "production") notices.push({ dot: "", title: t("notice.test_channel"), sub: t("notice.test_channel_sub") });
  if (!notices.some((n) => n.dot === "crit") && m && !nearDev)
    notices.unshift({ dot: "ok", title: t("notice.all_ok"), sub: t("notice.all_ok_sub") });

  return { pages, notices };
}
