import { useEffect, useId, useRef } from "react";
import { history, longHistory } from "../meters";

const clamp01 = (x: number) => Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0));

/** Half-circle arc gauge with a red limit tick (deviation, MPX power). */
export function Gauge({ frac, limitFrac, color = "#5CE1FF" }: { frac: number; limitFrac: number; color?: string }) {
  const id = useId().replace(/:/g, "");
  const f = clamp01(frac);
  const a = Math.PI * (1 - limitFrac);
  return (
    <svg viewBox="0 0 200 120" role="img" aria-hidden="true">
      <defs>
        <linearGradient id={`g${id}`} x1="0" x2="1">
          <stop offset="0" stopColor="#1BB7D8" /><stop offset=".7" stopColor="#5CE1FF" />
          <stop offset=".9" stopColor="#FFB547" /><stop offset="1" stopColor="#FF4D6A" />
        </linearGradient>
      </defs>
      <path d="M20 105 A80 80 0 0 1 180 105" fill="none" stroke="rgba(255,255,255,.07)" strokeWidth="12" strokeLinecap="round" />
      <path d="M20 105 A80 80 0 0 1 180 105" fill="none" stroke={`url(#g${id})`} strokeWidth="12" strokeLinecap="round"
        pathLength={100} strokeDasharray={`${f * 100} 100`} style={{ filter: `drop-shadow(0 0 6px ${color})`, transition: "stroke-dasharray .08s linear" }} />
      <line x1={100 + 80 * Math.cos(a)} y1={105 - 80 * Math.sin(a)} x2={100 + 96 * Math.cos(a)} y2={105 - 96 * Math.sin(a)}
        stroke="#FF4D6A" strokeWidth="3" strokeLinecap="round" />
      <line x1="100" y1="105" x2="100" y2="40" stroke="#fff" strokeWidth="2" strokeLinecap="round"
        style={{ transformOrigin: "100px 105px", transform: `rotate(${-90 + f * 180}deg)`, transition: "transform .08s linear" }} />
      <circle cx="100" cy="105" r="5" fill="#fff" />
    </svg>
  );
}

/** Horizontal bar between min and max, with optional peak hold and red limit marker. */
export function HBar({ value, min, max, peak, limit, scale }: { value: number; min: number; max: number; peak?: number; limit?: number; scale?: number[] }) {
  const p = (v: number) => clamp01((v - min) / (max - min)) * 100;
  return (
    <>
      <div className="hbar">
        <div className="f" style={{ width: `${p(value)}%` }} />
        {peak !== undefined && <div className="pk" style={{ left: `calc(${p(peak)}% - 1px)` }} />}
        {limit !== undefined && <div className="lim" style={{ left: `${p(limit)}%` }} />}
      </div>
      {scale && (
        <div className="scale">{scale.map((s) => <span key={s}>{s > 0 && min < 0 ? `+${s}` : s}</span>)}</div>
      )}
    </>
  );
}

export function MeterRow({ label, value, min, max, text, limit }: { label: string; value: number; min: number; max: number; text: string; limit?: number }) {
  return (
    <div className="meterrow">
      <span className="k">{label}</span>
      <HBar value={value} min={min} max={max} limit={limit} />
      <span className="v">{text}</span>
    </div>
  );
}

/** Vertical meter column. kind "gr" hangs from the top (gain reduction). */
export function VMeter({ label, value, min = -60, max = 0, kind = "", text }: { label: string; value: number; min?: number; max?: number; kind?: "" | "l" | "r" | "gr"; text: string }) {
  const h = clamp01((value - min) / (max - min)) * 100;
  return (
    <div className="vcol">
      <div className="vtrack">
        {[0.25, 0.5, 0.75].map((t) => <div key={t} className="tick" style={{ bottom: `${t * 100}%` }} />)}
        <div className={`f ${kind}`} style={{ height: `${h}%`, transition: "height .08s linear" }} />
      </div>
      <div className="k">{label}</div>
      <div className="n">{text}</div>
    </div>
  );
}

const DPR = () => Math.min(2, window.devicePixelRatio || 1);

function fit(c: HTMLCanvasElement) {
  const r = c.getBoundingClientRect();
  if (!r.width) return null;
  const d = DPR();
  const w = Math.round(r.width * d), h = Math.round(r.height * d);
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  return c.getContext("2d");
}

/** MPX spectrum 0 – maxKhz from /api/spectrum (dB re 100 % modulation). */
export function Spectrum({ db, maxKhz = 96, shownKhz = 80 }: { db: number[] | null; maxKhz?: number; shownKhz?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = fit(c);
    if (!ctx) return;
    const d = DPR(), W = c.width, H = c.height, axis = 14 * d, ph = H - axis;
    const lo = -90, hi = 0;
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = "rgba(120,160,255,.10)";
    ctx.lineWidth = 1;
    ctx.font = `${10 * d}px "JetBrains Mono", monospace`;
    ctx.fillStyle = "#6F81A6";
    for (let k = 0; k <= shownKhz; k += 10) {
      const x = (k / shownKhz) * W;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, ph); ctx.stroke();
      if (k < shownKhz) ctx.fillText(`${k}k`, x + 3 * d, H - 3 * d);
    }
    for (let v = hi; v >= lo; v -= 20) {
      const y = ((hi - v) / (hi - lo)) * ph;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
      if (v > lo) ctx.fillText(`${v}`, W - 26 * d, y + 11 * d);
    }
    // carriers
    const marks: [number, string][] = [[19, "#ffffff"], [38, "#FF7AC6"], [57, "#9D7BFF"], [66.5, "#9D7BFF"], [71.25, "#9D7BFF"], [76, "#9D7BFF"]];
    for (const [k, col] of marks) {
      const x = (k / shownKhz) * W;
      ctx.strokeStyle = col; ctx.globalAlpha = 0.18; ctx.setLineDash([3 * d, 4 * d]);
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, ph); ctx.stroke();
    }
    ctx.setLineDash([]); ctx.globalAlpha = 1;
    if (!db || !db.length) return;
    const n = Math.floor((db.length * shownKhz) / maxKhz);
    const pts: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const v = Math.max(lo, Math.min(hi, db[i]));
      pts.push([(i / (n - 1)) * W, ((hi - v) / (hi - lo)) * ph]);
    }
    const grad = ctx.createLinearGradient(0, 0, W, 0);
    const s = (k: number) => Math.min(1, k / shownKhz);
    grad.addColorStop(0, "#5CE1FF"); grad.addColorStop(s(17), "#5CE1FF"); grad.addColorStop(s(19), "#ffffff");
    grad.addColorStop(s(21), "#FF7AC6"); grad.addColorStop(s(54), "#FF7AC6"); grad.addColorStop(s(56), "#9D7BFF"); grad.addColorStop(1, "#9D7BFF");
    ctx.beginPath(); ctx.moveTo(0, ph);
    pts.forEach((p) => ctx.lineTo(p[0], p[1]));
    ctx.lineTo(W, ph); ctx.closePath();
    const fill = ctx.createLinearGradient(0, 0, 0, H);
    fill.addColorStop(0, "rgba(92,225,255,.30)"); fill.addColorStop(1, "rgba(92,225,255,0)");
    ctx.fillStyle = fill; ctx.fill();
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.strokeStyle = grad; ctx.lineWidth = 1.4 * d; ctx.shadowColor = "#5CE1FF"; ctx.shadowBlur = 6 * d; ctx.stroke(); ctx.shadowBlur = 0;
  }, [db, maxKhz, shownKhz]);
  return <canvas ref={ref} className="spec" />;
}

/** Output loudness over the last 60 s or 10 min (momentary and short-term). */
export function LufsPlot({ tick, target, long }: { tick: number; target?: number; long?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = fit(c);
    if (!ctx) return;
    const d = DPR(), W = c.width, H = c.height;
    const lo = -30, hi = 0, y = (v: number) => ((hi - Math.max(lo, Math.min(hi, v))) / (hi - lo)) * H;
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = "rgba(120,160,255,.10)"; ctx.lineWidth = 1;
    ctx.font = `${9 * d}px "JetBrains Mono", monospace`; ctx.fillStyle = "#6F81A6";
    for (let v = -5; v > lo; v -= 5) {
      ctx.beginPath(); ctx.moveTo(0, y(v)); ctx.lineTo(W, y(v)); ctx.stroke();
      ctx.fillText(String(v), 3 * d, y(v) - 2 * d);
    }
    if (target !== undefined) {
      ctx.strokeStyle = "rgba(61,255,176,.5)"; ctx.setLineDash([4 * d, 4 * d]);
      ctx.beginPath(); ctx.moveTo(0, y(target)); ctx.lineTo(W, y(target)); ctx.stroke(); ctx.setLineDash([]);
    }
    const now = Date.now();
    const span = long ? 600_000 : 60_000;
    const src = long ? longHistory : history;
    const x = (t: number) => W - ((now - t) / span) * W;
    const line = (key: "m" | "s", col: string, w: number) => {
      ctx.beginPath();
      let started = false;
      for (const p of src) {
        if (!Number.isFinite(p[key]) || p[key] < -70) { started = false; continue; }
        if (!started) { ctx.moveTo(x(p.t), y(p[key])); started = true; } else ctx.lineTo(x(p.t), y(p[key]));
      }
      ctx.strokeStyle = col; ctx.lineWidth = w * d; ctx.stroke();
    };
    if (!long) line("m", "rgba(92,225,255,.45)", 1);
    line("s", "#9D7BFF", 2);
  }, [tick, target, long]);
  return <canvas ref={ref} className="lufsplot" />;
}

export function RdsLcd({ ps, lps, rt, meta }: { ps: string; lps?: string; rt: string; meta: [string, string][] }) {
  return (
    <div className="lcd">
      <div className="ps">{(ps || "").padEnd(8, " ").slice(0, 8)}</div>
      {lps && <div className="lps" title="Long PS">{lps}</div>}
      <div className="rt">{rt || " "}</div>
      <div className="meta">{meta.map(([k, v]) => <span key={k}>{k} <b>{v}</b></span>)}</div>
    </div>
  );
}
