import { useState } from "react";
import { useTranslation } from "react-i18next";
import { post } from "../api";
import { MeterRow } from "../components/meters";
import { ApplyBar, Field, Kv, NumberInput, Panel, Seg, Slider, Tag, TextInput, ToggleLine, fmt } from "../components/ui";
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
  const host = window.location.hostname;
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

      <div className="row c2">
        <Panel title={t("input.push.title")} sub={t("input.push.sub")}
          right={<Tag kind={s?.push.client ? "ok" : s?.push.listening ? "ion" : i.push.enabled ? "crit" : ""}>
            {s?.push.client ? t("input.connected") : s?.push.listening ? t("input.waiting") : i.push.enabled ? t("input.off_error") : t("input.off")}</Tag>}>
          <ToggleLine title={t("input.push.enable")} desc={t("input.push.enable_help")} checked={i.push.enabled} onChange={(v) => d.set("input.push.enabled", v)} />
          <div className="fgrid">
            <Field label={t("input.port")} help={t("input.push.port_help")}>
              <NumberInput value={i.push.port} min={1024} max={65535} onChange={(v) => d.set("input.push.port", v)} />
            </Field>
            <Field label={t("input.push.mount")}>
              <TextInput value={i.push.mount} onChange={(v) => d.set("input.push.mount", v)} placeholder="/live" spellCheck={false} />
            </Field>
            <Field label={t("input.push.user")}>
              <TextInput value={i.push.user} onChange={(v) => d.set("input.push.user", v)} placeholder="source" spellCheck={false} autoComplete="off" />
            </Field>
            <Field label={t("input.password")} help={t("input.push.password_help")}>
              <TextInput type="password" value={i.push.password} onChange={(v) => d.set("input.push.password", v)} autoComplete="new-password" />
            </Field>
            <Field label={t("input.bind")} help={t("input.bind_help")} full>
              <TextInput value={i.push.bind} onChange={(v) => d.set("input.push.bind", v)} placeholder="0.0.0.0" spellCheck={false} />
            </Field>
          </div>
          {s?.push.error && <p className="note err">{s.push.error}</p>}
          <div className="ph" style={{ margin: "14px 0 6px" }}><h3>{t("input.howto")}</h3></div>
          <Kv rows={[
            [t("input.push.server"), <code key="h">{host}</code>],
            [t("input.port"), <code key="p">{c.push.port}</code>],
            [t("input.push.mount"), <code key="m">{c.push.mount}</code>],
            [t("input.push.user"), <code key="u">{c.push.user}</code>],
            [t("input.push.type"), t("input.push.type_val")],
            [t("input.push.format"), t("input.push.format_val")],
          ]} />
          {s?.push.client && <p className="note">{t("input.push.from", { client: s.push.client, agent: s.push.agent || "?" })}</p>}
        </Panel>

        <Panel title={t("input.srt.title")} sub={t("input.srt.sub")}
          right={<Tag kind={s?.srt.connected ? "ok" : s?.srt.listening ? "ion" : i.srt.enabled ? "crit" : ""}>
            {s?.srt.connected ? t("input.connected") : s?.srt.listening ? t("input.waiting") : i.srt.enabled ? t("input.off_error") : t("input.off")}</Tag>}>
          <ToggleLine title={t("input.srt.enable")} desc={t("input.srt.enable_help")} checked={i.srt.enabled} onChange={(v) => d.set("input.srt.enabled", v)} />
          <div className="fgrid">
            <Field label={t("input.srt.port")}>
              <NumberInput value={i.srt.port} min={1024} max={65535} onChange={(v) => d.set("input.srt.port", v)} />
            </Field>
            <Field label={t("input.srt.latency")} help={t("input.srt.latency_help")}>
              <NumberInput value={i.srt.latency_ms} min={20} max={8000} step={10} onChange={(v) => d.set("input.srt.latency_ms", v)} />
            </Field>
            <Field label={t("input.srt.passphrase")} help={t("input.srt.passphrase_help")} full>
              <TextInput type="password" value={i.srt.passphrase} onChange={(v) => d.set("input.srt.passphrase", v)} autoComplete="new-password" />
            </Field>
            <Field label={t("input.bind")} help={t("input.bind_help")} full>
              <TextInput value={i.srt.bind} onChange={(v) => d.set("input.srt.bind", v)} placeholder="0.0.0.0" spellCheck={false} />
            </Field>
          </div>
          {s?.srt.error && <p className="note err">{s.srt.error}</p>}
          {!i.srt.passphrase && i.srt.enabled && <p className="note">{t("input.srt.no_crypto")}</p>}
          <div className="ph" style={{ margin: "14px 0 6px" }}><h3>{t("input.howto")}</h3></div>
          <Kv rows={[
            [t("input.srt.mode"), t("input.srt.mode_val")],
            [t("input.srt.address"), <code key="a">{`srt://${host}:${c.srt.port}`}</code>],
            [t("input.srt.latency"), `${c.srt.latency_ms} ms`],
            [t("input.push.format"), t("input.srt.format_val")],
          ]} />
        </Panel>
      </div>
      <p className="note">{t("input.direct_note")}</p>

      <Panel title={t("input.choose")} sub={t("input.choose_sub")}
        right={s && <Tag kind={forced === "auto" ? "ok" : "warn"}>{forced === "auto" ? t("input.automatic") : t("input.manual")}</Tag>}>
        <div className="qa" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
          {(["auto", "push", "srt", "primary", "backup", "file"] as const).map((src) => {
            const missing = (src === "backup" && !c.backup_url) || (src === "file" && !c.fallback_file)
              || (src === "push" && !c.push.enabled) || (src === "srt" && !c.srt.enabled);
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
