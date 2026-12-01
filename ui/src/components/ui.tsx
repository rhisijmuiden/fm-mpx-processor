import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

export function Panel({ title, sub, right, children, className = "", style }: {
  title?: ReactNode; sub?: ReactNode; right?: ReactNode; children?: ReactNode; className?: string; style?: React.CSSProperties;
}) {
  return (
    <div className={`panel ${className}`} style={style}>
      {(title || right) && (
        <div className="ph">
          {title && <h3>{title}</h3>}
          {sub && <span className="sub">{sub}</span>}
          {right && <div className="r">{right}</div>}
        </div>
      )}
      {children}
    </div>
  );
}

export function Tag({ kind = "", children }: { kind?: "" | "ok" | "warn" | "ion" | "crit" | "plasma"; children: ReactNode }) {
  return <span className={`tag ${kind}`}>{children}</span>;
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <label className="tgl" title={label}>
      <input type="checkbox" checked={checked} disabled={disabled} aria-label={label} onChange={(e) => onChange(e.target.checked)} />
      <span></span>
    </label>
  );
}

export function ToggleLine({ title, desc, checked, onChange, disabled }: {
  title: ReactNode; desc?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean;
}) {
  return (
    <div className="tline">
      <div className="tx"><b>{title}</b>{desc && <span>{desc}</span>}</div>
      <Toggle checked={checked} onChange={onChange} disabled={disabled} label={typeof title === "string" ? title : undefined} />
    </div>
  );
}

export function Seg<T extends string | number | boolean>({ value, options, onChange }: {
  value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void;
}) {
  return (
    <div className="seg" role="radiogroup">
      {options.map((o) => (
        <button key={String(o.value)} type="button" role="radio" aria-checked={o.value === value}
          className={o.value === value ? "on" : ""} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function decimals(step: number) {
  const s = String(step);
  return s.includes(".") ? s.split(".")[1].length : 0;
}

/** Range slider with a value readout that turns into a number field on click. */
export function Slider({ label, value, min, max, step = 1, unit = "", onChange, wide, format, disabled }: {
  label: ReactNode; value: number; min: number; max: number; step?: number; unit?: string;
  onChange: (v: number) => void; wide?: boolean; format?: (v: number) => string; disabled?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  const v = Number.isFinite(value) ? value : min;
  const pct = ((Math.min(max, Math.max(min, v)) - min) / (max - min)) * 100;
  const shown = format ? format(v) : `${v.toFixed(decimals(step))}${unit ? " " + unit : ""}`;
  useEffect(() => {
    if (editing) ref.current?.select();
  }, [editing]);
  const commit = () => {
    const n = parseFloat(text.replace(",", "."));
    if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
    setEditing(false);
  };
  return (
    <div className={`sl ${wide ? "wide" : ""}`}>
      <label>{label}</label>
      <input type="range" min={min} max={max} step={step} value={v} disabled={disabled}
        style={{ ["--p" as string]: `${pct}%` }} onChange={(e) => onChange(parseFloat(e.target.value))} />
      {editing ? (
        <input ref={ref} className="num" value={text} inputMode="decimal" onChange={(e) => setText(e.target.value)}
          onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") setEditing(false); }} />
      ) : (
        <output tabIndex={0} onClick={() => { setText(String(v)); setEditing(true); }}
          onKeyDown={(e) => { if (e.key === "Enter") { setText(String(v)); setEditing(true); } }}>{shown}</output>
      )}
    </div>
  );
}

export function Field({ label, help, children, full }: { label: ReactNode; help?: ReactNode; children: ReactNode; full?: boolean }) {
  return (
    <div className="fld" style={full ? { gridColumn: "1/-1" } : undefined}>
      <label>{label}</label>
      {children}
      {help && <span className="help">{help}</span>}
    </div>
  );
}

export function TextInput({ value, onChange, ...rest }: { value: string; onChange: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  return <input className="inp" value={value} onChange={(e) => onChange(e.target.value)} {...rest} />;
}

export function NumberInput({ value, onChange, min, max, step = 1 }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <input className="inp" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        let n = parseFloat(text.replace(",", "."));
        if (!Number.isFinite(n)) n = value;
        if (min !== undefined) n = Math.max(min, n);
        if (max !== undefined) n = Math.min(max, n);
        n = Math.round(n / step) * step;
        onChange(n);
        setText(String(n));
      }} />
  );
}

export function Select<T extends string | number>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <select className="inp" value={String(value)} onChange={(e) => {
      const o = options.find((x) => String(x.value) === e.target.value);
      if (o) onChange(o.value);
    }}>
      {options.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
    </select>
  );
}

/** Floating bar with Apply / Revert for a page with unsaved changes. */
export function ApplyBar({ draft }: { draft: { dirty: boolean; apply: () => void; revert: () => void; saving: boolean; live: boolean; setLive: (v: boolean) => void } }) {
  const { t } = useTranslation();
  if (!draft.dirty && !draft.live) return null;
  return (
    <div className={`applybar ${draft.dirty ? "" : "idle"}`} role="region" aria-label={t("apply.region")}>
      <span className="msg">{draft.dirty ? (draft.live ? t("apply.sending") : t("apply.unsaved")) : t("apply.live_on")}</span>
      <label className="live">
        <Toggle checked={draft.live} onChange={draft.setLive} label={t("apply.live")} /> {t("apply.live")}
      </label>
      {!draft.live && (
        <>
          <button className="btn sm ghost" onClick={draft.revert} disabled={!draft.dirty || draft.saving}>{t("apply.revert")}</button>
          <button className="btn sm pri" onClick={draft.apply} disabled={!draft.dirty || draft.saving}>{draft.saving ? t("apply.saving") : t("apply.apply")}</button>
        </>
      )}
    </div>
  );
}

export function Kv({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <dl className="kv">
      {rows.map(([k, v], i) => (
        <div key={i} style={{ display: "contents" }}><dt>{k}</dt><dd>{v}</dd></div>
      ))}
    </dl>
  );
}

export const fmt = {
  n: (v: number, d = 1) => (Number.isFinite(v) ? (v < 0 ? "−" + Math.abs(v).toFixed(d) : v.toFixed(d)) : "–"),
  db: (v: number | undefined, d = 1) => (v === undefined || !Number.isFinite(v) || v < -150 ? "–∞" : v.toFixed(d)),
  signed: (v: number, d = 1) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(d),
  lufs: (v: number | undefined) => (v === undefined || !Number.isFinite(v) || v < -70 ? "–" : v.toFixed(1)),
  duration: (s: number) => {
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    return d ? `${d}d ${h}h ${m}m` : h ? `${h}h ${m}m` : `${m}m ${Math.floor(s % 60)}s`;
  },
};
