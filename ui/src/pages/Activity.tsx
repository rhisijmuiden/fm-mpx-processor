import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Panel } from "../components/ui";
import { usePoll } from "../hooks";
import type { LogEntry } from "../types";

export function Activity() {
  const { t, i18n } = useTranslation();
  const data = usePoll<{ entries: LogEntry[] }>("/api/log?limit=500", 5000);
  const [q, setQ] = useState("");
  const rows = useMemo(() => {
    const e = data?.entries ?? [];
    const f = q.trim().toLowerCase();
    return f ? e.filter((x) => `${x.action} ${x.detail}`.toLowerCase().includes(f)) : e;
  }, [data, q]);
  const when = (s: string) => new Date(s).toLocaleString(i18n.language === "nl" ? "nl-NL" : "en-GB");
  return (
    <Panel title={t("act.title")} sub={t("act.sub")} right={<input className="inp" style={{ width: 220 }} placeholder={t("act.filter")} value={q} onChange={(e) => setQ(e.target.value)} />}>
      <div className="tblwrap">
        <table className="tbl mtable">
          <thead><tr><th>{t("act.time")}</th><th>{t("act.action")}</th><th>{t("act.detail")}</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="mono">{when(r.at)}</td>
                <td className="mono">{t(`act.a.${r.action.split(" ")[0].replace(".", "_")}`, { defaultValue: r.action })}{r.action.includes(" ") ? ` ${r.action.split(" ").slice(1).join(" ")}` : ""}</td>
                <td className="wrap muted">{r.detail || "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <div className="empty">{data ? t("act.empty") : t("common.loading")}</div>}
      </div>
    </Panel>
  );
}
