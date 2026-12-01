import { useState } from "react";
import { useTranslation } from "react-i18next";
import { post } from "../api";
import { MeterRow } from "../components/meters";
import { ApplyBar, Field, Kv, Panel, Seg, Slider, Tag, TextInput, fmt } from "../components/ui";
import { useMeters } from "../meters";
import { useApp, useDraft } from "../store";

export function Input() {
  const { t } = useTranslation();
  const { status, toast, config } = useApp();
  const [busy, setBusy] = useState(false);
  const m = useMeters();
  const d = useDraft(["input"]);
  if (!d.draft) return null;
  const i = d.draft.input;
  const c = config!.input;
  const s = status?.input;
  const forced = s?.forced || "auto";
  const force = async (src: string) => {
    setBusy(true);
    try {
      await post("/api/input/source", { source: src });
      toast(src === "auto" ? t("qa.back_auto") : t("input.forced_to", { source: t(`input.source.${src}`) }));
    } catch (e) {
      toast((e as Error).message, "err");
    }
    setBusy(false);
  };

  return (
    <>
      <div className="row c2">
        <Panel title={t("input.sources")} right={s && <Tag kind={s.connected ? "ok" : "crit"}>{s.connected ? t("input.connected") : t("input.disconnected")}</Tag>}>
          <div className="fgrid">
            <Field label={t("input.url")} help={t("input.url_help")} full>
              <TextInput value={i.url} onChange={(v) => d.set("input.url", v)} placeholder="https://stream.example.nl/live.mp3" spellCheck={false} />
            </Field>
            <Field label={t("input.backup_url")} help={t("input.backup_help")} full>
              <TextInput value={i.backup_url} onChange={(v) => d.set("input.backup_url", v)} placeholder="https://backup.example.nl/live.aac" spellCheck={false} />
            </Field>
            <Field label={t("input.fallback_file")} help={t("input.fallback_help")} full>
              <TextInput value={i.fallback_file} onChange={(v) => d.set("input.fallback_file", v)} placeholder="/var/lib/pilot/fallback.mp3" spellCheck={false} />
            </Field>
          </div>
          <div className="tline" style={{ marginTop: 10 }}>
            <div className="tx"><b>{t("input.decoder")}</b><span>{t("input.decoder_help")}</span></div>
            <Seg value={i.decoder} onChange={(v) => d.set("input.decoder", v)}
              options={[{ value: "auto", label: t("input.dec_auto") }, { value: "ffmpeg", label: "ffmpeg" }, { value: "native", label: t("input.dec_native") }]} />
          </div>
        </Panel>

        <Panel title={t("input.timing")}>
          <Slider wide label={t("input.buffer")} value={i.buffer_ms / 1000} min={0.3} max={10} step={0.1} unit="s" onChange={(v) => d.set("input.buffer_ms", Math.round(v * 1000))} />
          <Slider wide label={t("input.failover")} value={i.failover_s} min={1} max={60} step={0.5} unit="s" onChange={(v) => d.set("input.failover_s", v)} />
          <Slider wide label={t("input.gain")} value={i.gain_db} min={-24} max={24} step={0.5} format={(v) => `${fmt.signed(v)} dB`} onChange={(v) => d.set("input.gain_db", v)} />
          <p className="note">{t("input.timing_note")}</p>
          <div className="ph" style={{ margin: "14px 0 6px" }}><h3>{t("input.levels")}</h3></div>
          <MeterRow label={t("input.peak_l")} value={m?.input_peak_db[0] ?? -99} min={-60} max={0} text={`${fmt.db(m?.input_peak_db[0])} dB`} />
          <MeterRow label={t("input.peak_r")} value={m?.input_peak_db[1] ?? -99} min={-60} max={0} text={`${fmt.db(m?.input_peak_db[1])} dB`} />
          <MeterRow label={t("input.loudness")} value={m?.input_loudness.short_term ?? -99} min={-40} max={0} text={`${fmt.lufs(m?.input_loudness.short_term)} LUFS`} />
        </Panel>
      </div>

      <Panel title={t("input.choose")} sub={t("input.choose_sub")}
        right={s && <Tag kind={forced === "auto" ? "ok" : "warn"}>{forced === "auto" ? t("input.automatic") : t("input.manual")}</Tag>}>
        <div className="qa" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
          {(["auto", "primary", "backup", "file"] as const).map((src) => {
            const missing = (src === "backup" && !c.backup_url) || (src === "file" && !c.fallback_file);
            return (
              <button key={src} type="button" className={`btn ${forced === src ? "on" : ""}`} aria-pressed={forced === src}
                disabled={busy || missing || !s} title={missing ? t("input.not_set") : undefined} onClick={() => force(src)}>
                {src === "auto" ? t("input.automatic") : t(`input.source.${src}`)}
              </button>
            );
          })}
        </div>
        <p className="note">{t("input.choose_note")}</p>
      </Panel>

      <Panel title={t("input.live")} sub={t("input.live_sub")}>
        {s ? (
          <Kv rows={[
            [t("input.active_source"), t(`input.source.${s.source}`, { defaultValue: s.source })],
            [t("input.address"), s.url || "–"],
            [t("input.station"), s.station || "–"],
            [t("input.now_playing"), s.now_playing || "–"],
            [t("input.format"), s.connected ? `${s.codec.toUpperCase()} · ${(s.sample_rate / 1000).toFixed(1)} kHz · ${s.channels === 1 ? "mono" : "stereo"} · ${s.decoder}` : "–"],
            [t("input.buffer_fill"), `${(s.buffer_ms / 1000).toFixed(2)} s / ${(s.target_ms / 1000).toFixed(2)} s`],
            [t("input.drift"), `${fmt.signed(s.drift_ppm, 1)} ppm`],
            [t("input.reconnects"), String(s.reconnects)],
            [t("input.underruns"), String(status?.engine.input_underruns ?? 0)],
            [t("input.last_error"), s.last_error ? <span className="err">{s.last_error}</span> : "–"],
          ]} />
        ) : <div className="empty">{t("common.loading")}</div>}
      </Panel>
      <ApplyBar draft={d} />
    </>
  );
}
