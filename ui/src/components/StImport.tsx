// Import a Stereo Tool preset (.sts): the engine translates it, we show what came
// across and save it as a normal PILOT preset (optionally loading it straight away).
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, post } from "../api";
import { useApp } from "../store";
import type { Config } from "../types";
import { MODULES } from "./Modules";
import { Kv, Tag, fmt } from "./ui";

interface Mapped { field: string; value: number; from: string }
interface StResult {
  name: string;
  st_version: string | null;
  processing: Config["processing"];
  mapped: Mapped[];
  skipped: string[];
  notes: string[];
  st_bands: number;
}

const MAX_BYTES = 8 * 1024 * 1024;

export function StImport({ disabled, onSaved, apply }: {
  disabled?: boolean;
  onSaved: () => void;
  apply: (name: string, msg?: string) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const { toast } = useApp();
  const file = useRef<HTMLInputElement>(null);
  const [res, setRes] = useState<StResult | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [details, setDetails] = useState(false);

  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > MAX_BYTES) { toast(t("proc.sti.too_big"), "err"); return; }
    setBusy(true);
    try {
      const r = await api<StResult>(`/api/presets/import/stereotool?filename=${encodeURIComponent(f.name)}`, {
        method: "POST",
        body: await f.arrayBuffer(),
        headers: { "Content-Type": "application/octet-stream" },
      });
      setRes(r);
      setName(r.name);
      setDetails(false);
    } catch (e) {
      toast((e as Error).message, "err");
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  };

  const save = async (load: boolean) => {
    if (!res || !name.trim()) return;
    setBusy(true);
    try {
      const n = name.trim();
      const desc = t("proc.sti.desc", { version: res.st_version ?? "?" });
      await post("/api/presets", { name: n, description: desc, processing: res.processing });
      onSaved();
      if (load) await apply(n, t("proc.preset_loaded", { name: n }));
      else toast(t("proc.preset_saved", { name: n }));
      setRes(null);
    } catch (e) {
      toast((e as Error).message, "err");
    } finally {
      setBusy(false);
    }
  };

  const p = res?.processing;
  return (
    <>
      <input ref={file} type="file" accept=".sts,.ini,text/plain" hidden onChange={(e) => pick(e.target.files?.[0])} />
      <button className="btn sm" disabled={disabled || busy} title={disabled ? t("proc.apply_first") : t("proc.sti.hint")}
        onClick={() => file.current?.click()}>{busy && !res ? t("proc.sti.reading") : t("proc.sti.button")}</button>

      {res && p && (
        <div className="stimport" role="region" aria-label={t("proc.sti.title")}>
          <div className="stimport-head">
            <b>{t("proc.sti.title")}</b>
            {res.st_version && <Tag>Stereo Tool {res.st_version}</Tag>}
          </div>
          <p className="note">{t("proc.sti.intro")}</p>
          <Kv rows={[
            [t("proc.st.agc"), p.agc.enabled
              ? `${t("common.on")} · ${fmt.n(p.agc.attack_db_s, 1)} / ${fmt.n(p.agc.release_db_s, 1)} dB/s`
              : t("common.off")],
            [t("proc.st.multiband"), p.multiband.enabled
              ? `${t("proc.sti.bands", { n: res.st_bands })} · ${p.multiband.crossovers_hz.map((f) => (f >= 1000 ? `${fmt.n(f / 1000, 1)}k` : Math.round(f))).join(" / ")} Hz`
              : t("common.off")],
            [t("proc.threshold"), p.multiband.enabled ? p.multiband.bands.map((b) => fmt.n(b.threshold_db, 0)).join(" / ") + " dB" : "—"],
            [t("proc.ratio"), p.multiband.enabled ? p.multiband.bands.map((b) => `${fmt.n(b.ratio, 1)}:1`).join(" / ") : "—"],
            [t("proc.st.limiter"), `${fmt.n(p.limiter.drive_db, 1)} dB drive`],
            [t("proc.st.clipper"), `${fmt.n(p.clipper.drive_db, 1)} dB drive`],
            [t("proc.sti.modules"), MODULES.filter((d) => p.modules?.[d.id]?.enabled).map((d) => t(`proc.mod.${d.id}.name`)).join(", ") || t("proc.sti.none")],
          ]} />
          {res.notes.map((n) => <p key={n} className="note warnnote">{t(`proc.sti.note.${n}`)}</p>)}
          {res.skipped.length > 0 && (
            <p className="note">{t("proc.sti.skipped")} {res.skipped.join(", ")}</p>
          )}
          <button type="button" className="linkbtn" aria-expanded={details} onClick={() => setDetails(!details)}>
            {details ? t("proc.sti.hide_details") : t("proc.sti.show_details", { n: res.mapped.length })}
          </button>
          {details && (
            <div className="stimport-map">
              <Kv rows={res.mapped.map((m) => [<span title={m.from}>{m.field}</span>, String(Math.round(m.value * 100) / 100)])} />
            </div>
          )}
          <form className="stimport-save" onSubmit={(e) => { e.preventDefault(); save(true); }}>
            <input className="inp" value={name} maxLength={64} aria-label={t("proc.preset_name")} placeholder={t("proc.preset_name")} onChange={(e) => setName(e.target.value)} />
            <button type="button" className="btn sm ghost" disabled={busy} onClick={() => setRes(null)}>{t("proc.sti.cancel")}</button>
            <button type="button" className="btn sm" disabled={busy || !name.trim()} onClick={() => save(false)}>{t("proc.sti.save")}</button>
            <button type="submit" className="btn sm pri" disabled={busy || !name.trim()}>{t("proc.sti.save_load")}</button>
          </form>
        </div>
      )}
    </>
  );
}
