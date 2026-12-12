import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { get } from "../api";
import { Icon, type IconName } from "../components/icons";
import { ApplyBar, Field, Kv, NumberInput, Panel, Seg, Select, Slider, Tag, TextInput, Toggle } from "../components/ui";
import { useApp, useDraft } from "../store";
import type { OutputStatus } from "../types";

function StatusTag({ s }: { s?: OutputStatus }) {
  const { t } = useTranslation();
  if (!s || !s.enabled) return <Tag>{t("common.off")}</Tag>;
  if (s.error) return <Tag kind="crit">{t("out.error")}</Tag>;
  return s.running ? <Tag kind="ok">{s.role === "master" ? t("out.running_master") : t("out.running")}</Tag> : <Tag kind="warn">{t("out.starting")}</Tag>;
}

function OutCard({ icon, title, desc, enabled, onToggle, s, children }: {
  icon: IconName; title: string; desc: string; enabled: boolean; onToggle: (v: boolean) => void; s?: OutputStatus; children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="panel outc">
      <div className="hd">
        <div className="ic"><Icon name={icon} /></div>
        <div><b>{title}</b><span>{desc}</span></div>
        <StatusTag s={s} />
        <Toggle checked={enabled} onChange={onToggle} label={title} />
      </div>
      {children}
      {s?.enabled && (
        <Kv rows={[
          [t("out.target"), s.target || "–"],
          [t("out.format"), s.sample_rate ? `${s.format} · ${(s.sample_rate / 1000).toFixed(0)} kHz` : s.format || "–"],
          [t("out.underruns"), `${s.underruns} / ${s.overruns}`],
          ...(s.detail ? [[t("out.detail"), s.detail] as [string, string]] : []),
          ...(s.error ? [[t("out.error"), <span className="err">{s.error}</span>] as [string, ReactNode]] : []),
        ]} />
      )}
    </div>
  );
}

function DeviceInput({ value, onChange, list, id }: { value: string; onChange: (v: string) => void; list: { id: string; name: string }[]; id: string }) {
  return (
    <>
      <TextInput value={value} onChange={onChange} list={id} spellCheck={false} />
      <datalist id={id}>{list.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</datalist>
    </>
  );
}

/** Wire bitrate of the MPX-over-IP stream in Mbit/s (same formula as the engine). */
function aes67Mbit(bits: number, ptimeUs: number) {
  const spp = (192000 * ptimeUs) / 1e6;
  return ((192000 / spp) * (spp * (bits === 16 ? 2 : 3) + 58) * 8) / 1e6;
}

export function Outputs() {
  const { t } = useTranslation();
  const { status } = useApp();
  const d = useDraft(["outputs"]);
  const [devices, setDevices] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => { get<{ playback: { id: string; name: string }[] }>("/api/devices").then((r) => setDevices(r.playback)).catch(() => {}); }, []);
  if (!d.draft) return null;
  const o = d.draft.outputs;
  const st = (n: string) => status?.outputs.find((x) => x.name === n);
  const s = (k: string) => (v: unknown) => d.set(`outputs.${k}`, v);

  return (
    <>
      <Panel title={t("out.path")}>
        <div className="path">
          <div className="st"><b>PILOT</b>Debian 13</div><span className="ar">→</span>
          <div className="st"><b>ALSA loopback</b>192 kHz MPX</div><span className="ar">→</span>
          <div className="st"><b>MicroMPX encoder</b>Thimeo · UDP</div><span className="ar">→</span>
          <div className="st"><b>Phantomtronics uMPX</b>192.168.1.67</div><span className="ar">→</span>
          <div className="st"><b>Elenos Indium</b>FM TX</div><span className="ar">↺</span>
          <div className="st"><b>Deva DB45</b>{t("out.monitor")}</div>
        </div>
      </Panel>

      <div className="row c2">
        <OutCard icon="micrompx" title="MicroMPX" desc={t("out.micrompx_desc")} enabled={o.micrompx.enabled} onToggle={s("micrompx.enabled")} s={st("micrompx")}>
          <div className="fgrid">
            <Field label={t("out.device")} help={t("out.micrompx_device_help")}><DeviceInput id="dev-m" value={o.micrompx.device} onChange={s("micrompx.device")} list={devices} /></Field>
            <Field label={t("out.encoder_url")} help={t("out.encoder_url_help")}><TextInput value={o.micrompx.encoder_status_url} onChange={s("micrompx.encoder_status_url")} placeholder="http://127.0.0.1:8571" /></Field>
          </div>
          <Slider wide label={t("out.level")} value={o.micrompx.level_db} min={-40} max={0} step={0.1} unit="dB" onChange={s("micrompx.level_db")} />
        </OutCard>

        <OutCard icon="soundcard" title={t("output.name.soundcard")} desc={t("out.soundcard_desc")} enabled={o.soundcard.enabled} onToggle={s("soundcard.enabled")} s={st("soundcard")}>
          <div className="fgrid">
            <Field label={t("out.device")}><DeviceInput id="dev-s" value={o.soundcard.device} onChange={s("soundcard.device")} list={devices} /></Field>
            <Field label={t("out.signal")}>
              <Seg value={o.soundcard.mode} onChange={s("soundcard.mode")} options={[{ value: "mpx", label: t("out.mode_mpx") }, { value: "audio", label: t("out.mode_audio") }]} />
            </Field>
          </div>
          <Slider wide label={t("out.level")} value={o.soundcard.level_db} min={-40} max={0} step={0.1} unit="dB" onChange={s("soundcard.level_db")} />
        </OutCard>

        <OutCard icon="sdr" title="SDR" desc={t("out.sdr_desc")} enabled={o.sdr.enabled} onToggle={s("sdr.enabled")} s={st("sdr")}>
          <div className="fgrid">
            <Field label={t("out.command")} help={t("out.command_help")} full><TextInput value={o.sdr.command} onChange={s("sdr.command")} spellCheck={false} /></Field>
            <Field label={t("out.iq_format")}>
              <Select value={o.sdr.format} onChange={s("sdr.format")} options={[{ value: "cs8", label: "cs8 (HackRF)" }, { value: "cs16", label: "cs16 (Lime, Pluto)" }, { value: "cf32", label: "cf32" }]} />
            </Field>
            <Field label={t("out.iq_rate")} help={`192 kHz × ${o.sdr.upsample} = ${((192 * o.sdr.upsample) / 1000).toFixed(2)} MS/s`}>
              <NumberInput value={o.sdr.upsample} min={2} max={40} step={1} onChange={s("sdr.upsample")} />
            </Field>
          </div>
          <p className="note warnc">{t("out.sdr_warning")}</p>
        </OutCard>

        <OutCard icon="stream" title="Stream" desc={t("out.stream_desc")} enabled={o.stream.enabled} onToggle={s("stream.enabled")} s={st("stream")}>
          <div className="fgrid">
            <Field label={t("out.stream_url")} help={t("out.stream_url_help")} full><TextInput type="password" value={o.stream.url} onChange={s("stream.url")} placeholder="icecast://source:password@host:8000/mount" autoComplete="off" /></Field>
            <Field label={t("out.codec")}>
              <Seg value={o.stream.codec} onChange={s("stream.codec")} options={[{ value: "mp3", label: "MP3" }, { value: "aac", label: "AAC" }]} />
            </Field>
            <Field label={t("out.bitrate")}>
              <Select value={o.stream.bitrate_kbps} onChange={s("stream.bitrate_kbps")} options={[64, 96, 128, 160, 192, 256, 320].map((b) => ({ value: b, label: `${b} kbit/s` }))} />
            </Field>
          </div>
        </OutCard>
      </div>

      <div className="row">
        <OutCard icon="aes67" title={t("output.name.aes67")} desc={t("out.aes67_desc")} enabled={o.aes67.enabled} onToggle={s("aes67.enabled")} s={st("aes67")}>
          <div className="fgrid">
            <Field label={t("out.aes67_dest")} help={t("out.aes67_dest_help")}><TextInput value={o.aes67.dest} onChange={s("aes67.dest")} placeholder="239.69.192.1" spellCheck={false} /></Field>
            <Field label={t("out.aes67_port")}><NumberInput value={o.aes67.port} min={1024} max={65534} step={2} onChange={s("aes67.port")} /></Field>
            <Field label={t("out.aes67_bits")}>
              <Seg value={o.aes67.bits} onChange={s("aes67.bits")} options={[{ value: 24, label: "L24" }, { value: 16, label: "L16" }]} />
            </Field>
            <Field label={t("out.aes67_ptime")} help={t("out.aes67_ptime_help")}>
              <Select value={o.aes67.ptime_us} onChange={s("aes67.ptime_us")} options={[
                { value: 125, label: "0.125 ms (24)" }, { value: 250, label: "0.25 ms (48)" },
                { value: 1000, label: "1 ms (192)" }, { value: 2000, label: "2 ms (384)" },
              ]} />
            </Field>
            <Field label={t("out.aes67_iface")} help={t("out.aes67_iface_help")}><TextInput value={o.aes67.interface_ip} onChange={s("aes67.interface_ip")} placeholder="10.100.4.110" spellCheck={false} /></Field>
            <Field label={t("out.aes67_ttl")}><NumberInput value={o.aes67.ttl} min={1} max={64} step={1} onChange={s("aes67.ttl")} /></Field>
            <Field label={t("out.aes67_name")}><TextInput value={o.aes67.session_name} onChange={s("aes67.session_name")} maxLength={64} /></Field>
            <Field label={t("out.aes67_pt")} help={t("out.aes67_pt_help")}><NumberInput value={o.aes67.payload_type} min={96} max={127} step={1} onChange={s("aes67.payload_type")} /></Field>
            <Field label="DSCP" help={t("out.aes67_dscp_help")}><NumberInput value={o.aes67.dscp} min={0} max={63} step={1} onChange={s("aes67.dscp")} /></Field>
            <Field label={t("out.aes67_sap")} help={t("out.aes67_sap_help")}><Toggle checked={o.aes67.sap} onChange={s("aes67.sap")} label={t("out.aes67_sap")} /></Field>
          </div>
          <Slider wide label={t("out.level")} value={o.aes67.level_db} min={-40} max={0} step={0.1} unit="dB" onChange={s("aes67.level_db")} />
          <p className="note">
            {t("out.aes67_bw", { mbit: aes67Mbit(o.aes67.bits, o.aes67.ptime_us).toFixed(1) })}{" "}
            <a href="/api/outputs/aes67.sdp" download="pilot-mpx.sdp">{t("out.aes67_sdp")}</a>
          </p>
          <p className="note">{t("out.aes67_note")}</p>
        </OutCard>
      </div>
      <ApplyBar draft={d} />
    </>
  );
}
