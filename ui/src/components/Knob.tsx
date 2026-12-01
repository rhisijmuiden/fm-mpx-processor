import { useEffect, useRef, useState } from "react";

const SWEEP = 270; // degrees of travel
const R = 30;
const CIRC = 2 * Math.PI * R;

interface Props {
  label: string; value: number; min: number; max: number; step?: number;
  /** Shown value, e.g. "−22 dB". */
  format?: (v: number) => string;
  /** Logarithmic travel for times and ratios. */
  log?: boolean;
  disabled?: boolean;
  onChange: (v: number) => void;
}

/**
 * Rotary control. Drag up/down (or use the arrow keys / mouse wheel) to turn it,
 * or type a value in the box under it.
 */
export function Knob({ label, value, min, max, step = 1, format, log, disabled, onChange }: Props) {
  const toFrac = (v: number) => {
    const c = Math.max(min, Math.min(max, v));
    return log ? Math.log(c / min) / Math.log(max / min) : (c - min) / (max - min);
  };
  const fromFrac = (f: number) => {
    const x = Math.max(0, Math.min(1, f));
    const raw = log ? min * Math.pow(max / min, x) : min + x * (max - min);
    const q = Math.round(raw / step) * step;
    return Math.max(min, Math.min(max, parseFloat(q.toFixed(4))));
  };
  const frac = toFrac(value);
  const shown = format ? format(value) : String(value);
  const [text, setText] = useState<string | null>(null);
  const drag = useRef<{ y: number; f: number } | null>(null);
  const cancel = useRef(false);
  const svgRef = useRef<SVGSVGElement>(null);

  // Wheel needs a non-passive listener to stop the page from scrolling.
  useEffect(() => {
    const el = svgRef.current;
    if (!el || disabled) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      onChange(fromFrac(toFrac(value) + (e.deltaY < 0 ? 0.02 : -0.02)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });

  const onKey = (e: React.KeyboardEvent) => {
    if (disabled) return;
    const big = e.shiftKey ? 0.1 : 0.02;
    let f: number | null = null;
    if (e.key === "ArrowUp" || e.key === "ArrowRight") f = frac + big;
    else if (e.key === "ArrowDown" || e.key === "ArrowLeft") f = frac - big;
    else if (e.key === "Home") f = 0;
    else if (e.key === "End") f = 1;
    if (f === null) return;
    e.preventDefault();
    // Make sure one key press always moves at least one step.
    let v = fromFrac(f);
    if (v === value && f !== frac) v = Math.max(min, Math.min(max, value + (f > frac ? step : -step)));
    onChange(v);
  };

  const commit = () => {
    if (text === null || cancel.current) {
      cancel.current = false;
      setText(null);
      return;
    }
    const n = parseFloat(text.replace(",", ".").replace("−", "-").replace(/[^0-9.+-]/g, ""));
    if (Number.isFinite(n)) onChange(Math.max(min, Math.min(max, n)));
    setText(null);
  };

  const ang = -135 + frac * SWEEP;
  const rad = ((ang - 90) * Math.PI) / 180;
  const arcLen = (SWEEP / 360) * CIRC;

  return (
    <div className={`knob ${disabled ? "dis" : ""}`}>
      <svg ref={svgRef} viewBox="0 0 80 80" role="slider" tabIndex={disabled ? -1 : 0} aria-label={label} aria-valuemin={min} aria-valuemax={max}
        aria-valuenow={value} aria-valuetext={shown} aria-disabled={disabled} onKeyDown={onKey}
        onPointerDown={(e) => {
          if (disabled) return;
          (e.target as Element).setPointerCapture(e.pointerId);
          drag.current = { y: e.clientY, f: frac };
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const f = drag.current.f + (drag.current.y - e.clientY) / (e.shiftKey ? 600 : 160);
          const v = fromFrac(f);
          if (v !== value) onChange(v);
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}>
        <circle cx="40" cy="40" r={R} fill="none" stroke="rgba(255,255,255,.08)" strokeWidth="6" strokeLinecap="round"
          strokeDasharray={`${arcLen} ${CIRC}`} transform="rotate(135 40 40)" />
        <circle cx="40" cy="40" r={R} fill="none" stroke="var(--ion)" strokeWidth="6" strokeLinecap="round"
          strokeDasharray={`${Math.max(0.01, frac * arcLen)} ${CIRC}`} transform="rotate(135 40 40)" />
        <circle cx="40" cy="40" r="20" fill="#101A30" stroke="rgba(120,160,255,.25)" />
        <line x1="40" y1="40" x2={40 + Math.cos(rad) * 16} y2={40 + Math.sin(rad) * 16} stroke="#E8F1FF" strokeWidth="3" strokeLinecap="round" />
      </svg>
      <span className="lbl">{label}</span>
      <input value={text ?? shown} disabled={disabled} aria-label={label} inputMode="decimal"
        onFocus={(e) => { setText(String(value)); requestAnimationFrame(() => e.target.select()); }}
        onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") { cancel.current = true; (e.target as HTMLInputElement).blur(); } }} />
    </div>
  );
}
