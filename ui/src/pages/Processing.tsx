import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { del, get, post } from "../api";
import { Chain } from "../components/Chain";
import { ApplyBar, Panel, Seg, Slider, Tag, Toggle, ToggleLine, fmt } from "../components/ui";
import { useMeters } from "../meters";
import { useApp, useDraft } from "../store";
import type { Config, Preset } from "../types";

const hz = (f: number) => (f >= 1000 ? `${(f / 1000).toFixed(f % 1000 ? 1 : 0)}k` : `${Math.round(f)}`);

function Presets({ dirty }: { dirty: boolean }) {
  const { t } = useTranslation();
  const { setConfig, toast } = useApp();
  const [list, setList] = useState<Preset[]>([]);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);
  const load = useCallback(() => get<{ presets: Preset[] }>("/api/presets").then((r) => setList(r.presets)).catch(() => {}), []);
  useEffect(() => { load(); }, [load]);

  const apply = async (n: string) => {
    try {
      const r = await post<{ config: Config }>(`/api/presets/${encodeURIComponent(n)}/apply`);
      setConfig(r.config);
      toast(t("proc.preset_loaded", { name: n }));
    } catch (e) { toast((e as Error).message, "err"); }
  };
  const save = async () => {
    if (!name.trim()) return;
    try {
      await post("/api/presets", { name: name.trim(), description: desc.trim() });
      toast(t("proc.preset_saved", { name: name.trim() }));
      setName(""); setDesc(""); load();
    } catch (e) { toast((e as Error).message, "err"); }
  };
  const remove = async (n: string) => {
    if (confirm !== n) { setConfirm(n); setTimeout(() => setConfirm(null), 4000); return; }
    try { await del(`/api/presets/${encodeURIComponent(n)}`); setConfirm(null); load(); } catch (e) { toast((e as Error).message, "err"); }
  };

  return (
    <Panel title={t("proc.presets")} sub={t("proc.presets_sub")}>
      <div className="plist">
        {list.map((p) => (
          <div className="it" key={p.name}>
            <div className="tx"><b>{p.name}</b><span>{p.description || " "}</span></div>
            <button className="btn sm" onClick={() => apply(p.name)}>{t("proc.load")}</button>
            <button className={`btn sm ghost danger`} onClick={() => remove(p.name)}>{confirm === p.name ? t("common.confirm_delete") : t("common.delete")}</button>
          </div>
        ))}
        {!list.length && <div className="empty">{t("proc.no_presets")}</div>}
      </div>
      <div className="hstack" style={{ marginTop: 12 }}>
        <input className="inp" style={{ flex: "1 1 160px" }} placeholder={t("proc.preset_name")} value={name} maxLength={64} onChange={(e) => setName(e.target.value)} />
        <input className="inp" style={{ flex: "2 1 200px" }} placeholder={t("proc.preset_desc")} value={desc} onChange={(e) => setDesc(e.target.value)} />
        <button className="btn sm pri" onClick={save} disabled={!name.trim() || dirty} title={dirty ? t("proc.apply_first") : undefined}>{t("proc.save_current")}</button>
      </div>
    </Panel>
  );
}

export function Processing() {
  const { t } = useTranslation();
  const m = useMeters();
  const d = useDraft(["processing"]);
  if (!d.draft) return null;
  const p = d.draft.processing;
  const s = (path: string) => (v: unknown) => d.set(`processing.${path}`, v);
  const xo = p.multiband.crossovers_hz;
  const edges = [20, ...xo, 15000];

  return (
    <>
      <Panel title={t("dash.chain")} right={<Tag kind={p.bypass ? "warn" : "ok"}>{p.bypass ? t("proc.bypassed") : t("proc.active")}</Tag>}>
        <Chain />
        <ToggleLine title={t("proc.bypass")} desc={t("proc.bypass_help")} checked={p.bypass} onChange={s("bypass")} />
      </Panel>

      <Presets dirty={d.dirty} />

      <div className="row c3">
        <Panel title="AGC" sub={t("proc.agc_sub")} right={<Toggle checked={p.agc.enabled} onChange={s("agc.enabled")} label="AGC" />}>
          <Slider label={t("proc.target")} value={p.agc.target_db} min={-40} max={-6} step={0.5} unit="dB" onChange={s("agc.target_db")} />
          <Slider label={t("proc.max_gain")} value={p.agc.max_gain_db} min={0} max={30} step={0.5} unit="dB" onChange={s("agc.max_gain_db")} />
          <Slider label={t("proc.min_gain")} value={p.agc.min_gain_db} min={-30} max={0} step={0.5} unit="dB" onChange={s("agc.min_gain_db")} />
          <Slider label={t("proc.gate")} value={p.agc.gate_db} min={-80} max={-20} step={1} unit="dB" onChange={s("agc.gate_db")} />
          <Slider label={t("proc.attack")} value={p.agc.attack_db_s} min={0.1} max={50} step={0.1} unit="dB/s" onChange={s("agc.attack_db_s")} />
          <Slider label={t("proc.release")} value={p.agc.release_db_s} min={0.1} max={50} step={0.1} unit="dB/s" onChange={s("agc.release_db_s")} />
          <p className="note">{t("proc.agc_now")}: <span className="mono" style={{ color: "var(--ion)" }}>{m ? `${fmt.signed(m.agc_gain_db)} dB` : "–"}</span>{m?.agc_gated ? ` · ${t("dash.gated")}` : ""}</p>
        </Panel>

        <Panel title={t("proc.emph_limiter")} right={<Toggle checked={p.limiter.enabled} onChange={s("limiter.enabled")} label={t("proc.limiter")} />}>
          <div className="tline">
            <div className="tx"><b>{t("proc.emphasis")}</b><span>{t("proc.emphasis_help")}</span></div>
            <Seg value={p.emphasis} onChange={s("emphasis")} options={[{ value: "50us", label: "50 µs" }, { value: "75us", label: "75 µs" }, { value: "off", label: t("common.off") }]} />
          </div>
          <Slider label={t("proc.drive")} value={p.limiter.drive_db} min={-12} max={12} step={0.1} format={(v) => `${fmt.signed(v)} dB`} onChange={s("limiter.drive_db")} />
          <Slider label={t("proc.ceiling")} value={p.limiter.ceiling_db} min={-12} max={0} step={0.1} unit="dB" onChange={s("limiter.ceiling_db")} />
          <Slider label={t("proc.release")} value={p.limiter.release_ms} min={5} max={2000} step={5} unit="ms" onChange={s("limiter.release_ms")} />
          <p className="note">{t("proc.limiter_now")}: <span className="mono" style={{ color: "var(--plasma)" }}>{m ? `${m.limiter_gr_db.toFixed(1)} dB` : "–"}</span></p>
        </Panel>

        <Panel title={t("proc.clipper")} sub={t("proc.clipper_sub")} right={<Toggle checked={p.clipper.enabled} onChange={s("clipper.enabled")} label={t("proc.clipper")} />}>
          <Slider label={t("proc.drive")} value={p.clipper.drive_db} min={-6} max={9} step={0.1} format={(v) => `${fmt.signed(v)} dB`} onChange={s("clipper.drive_db")} />
          <Slider label={t("proc.knee")} value={p.clipper.knee * 100} min={50} max={100} step={1} unit="%" onChange={(v) => d.set("processing.clipper.knee", v / 100)} />
          <p className="note">{t("proc.clipper_note")}</p>
          <p className="note">{t("proc.clipper_now")}: <span className="mono" style={{ color: "var(--ion)" }}>{m ? `${(m.clipper_activity * 100).toFixed(2)} %` : "–"}</span></p>
        </Panel>
      </div>

      <Panel title={t("proc.multiband")} sub={t("proc.multiband_sub")} right={<Toggle checked={p.multiband.enabled} onChange={s("multiband.enabled")} label={t("proc.multiband")} />}>
        <div className="ph" style={{ marginBottom: 6 }}><h3 style={{ fontSize: 11 }}>{t("proc.crossovers")}</h3></div>
        <div className="row c4" style={{ gap: 12 }}>
          {xo.map((f, i) => (
            <Slider key={i} label={`${i + 1} ↔ ${i + 2}`} value={f} min={i === 0 ? 50 : xo[i - 1] * 1.25} max={i === 3 ? 12000 : xo[i + 1] / 1.25} step={10}
              format={(v) => `${hz(v)} Hz`} onChange={(v) => d.set(`processing.multiband.crossovers_hz.${i}`, v)} />
          ))}
        </div>
        <div className="bands" style={{ marginTop: 14 }}>
          {p.multiband.bands.map((b, i) => {
            const gr = m?.band_gr_db[i] ?? 0;
            const bs = (k: string) => (v: unknown) => d.set(`processing.multiband.bands.${i}.${k}`, v);
            return (
              <div key={i} className={`band ${b.enabled ? "" : "off"}`}>
                <div className="hd"><h4>{t("proc.band")} {i + 1}</h4><Toggle checked={b.enabled} onChange={bs("enabled")} label={`${t("proc.band")} ${i + 1}`} /></div>
                <div className="rng">{hz(edges[i])} – {hz(edges[i + 1])} Hz</div>
                <div className="grbar" title={t("proc.gr")}><span style={{ width: `${Math.min(100, (gr / 15) * 100)}%` }} /></div>
                <div className="rng">GR {gr.toFixed(1)} dB</div>
                {([
                  ["threshold_db", t("proc.threshold"), -60, 0, 0.5, "dB"],
                  ["ratio", t("proc.ratio"), 1, 20, 0.1, ":1"],
                  ["knee_db", t("proc.knee"), 0, 24, 0.5, "dB"],
                  ["attack_ms", t("proc.attack"), 0.1, 500, 0.1, "ms"],
                  ["release_ms", t("proc.release"), 5, 5000, 5, "ms"],
                  ["makeup_db", t("proc.makeup"), 0, 24, 0.5, "dB"],
                  ["gain_db", t("proc.band_gain"), -24, 12, 0.5, "dB"],
                ] as const).map(([k, label, min, max, step, unit]) => (
                  <div className="sl" key={k}>
                    <div><label>{label}</label><output>{(b[k] as number).toFixed(step < 1 ? 1 : 0)} {unit}</output></div>
                    <input type="range" min={min} max={max} step={step} value={b[k] as number} aria-label={`${label} ${i + 1}`}
                      style={{ ["--p" as string]: `${(((b[k] as number) - min) / (max - min)) * 100}%` }}
                      onChange={(e) => bs(k)(parseFloat(e.target.value))} />
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </Panel>

      <ApplyBar draft={d} />
    </>
  );
}
