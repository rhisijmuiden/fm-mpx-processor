// Live meter stream over the WebSocket. Components subscribe with useMeters();
// the loudness history keeps the last 60 s at 10 Hz and 10 minutes at 1 Hz.
import { useSyncExternalStore } from "react";
import type { Meters } from "./types";

type Listener = () => void;
let current: Meters | null = null;
let connected = false;
const listeners = new Set<Listener>();
export const history: { t: number; m: number; s: number }[] = [];
export const longHistory: { t: number; m: number; s: number }[] = [];
let ws: WebSocket | null = null;
let retry = 0;
let stopped = true;

function emit() {
  listeners.forEach((l) => l());
}

function connect() {
  if (stopped) return;
  const url = (location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/api/ws";
  ws = new WebSocket(url);
  ws.onopen = () => {
    connected = true;
    retry = 0;
    emit();
  };
  ws.onmessage = (e) => {
    try {
      const d = JSON.parse(e.data);
      if (d.meters) {
        current = d.meters;
        const now = Date.now();
        const last = history[history.length - 1];
        if (!last || now - last.t >= 100) {
          history.push({ t: now, m: d.meters.output_loudness.momentary, s: d.meters.output_loudness.short_term });
          while (history.length && now - history[0].t > 60_000) history.shift();
        }
        const lastL = longHistory[longHistory.length - 1];
        if (!lastL || now - lastL.t >= 1000) {
          longHistory.push({ t: now, m: d.meters.output_loudness.momentary, s: d.meters.output_loudness.short_term });
          while (longHistory.length && now - longHistory[0].t > 600_000) longHistory.shift();
        }
        emit();
      }
    } catch {
      /* ignore malformed frame */
    }
  };
  ws.onclose = () => {
    connected = false;
    emit();
    ws = null;
    if (!stopped) setTimeout(connect, Math.min(5000, 500 * 2 ** retry++));
  };
}

export function startMeters() {
  if (!stopped) return;
  stopped = false;
  connect();
}

export function stopMeters() {
  stopped = true;
  ws?.close();
}

function subscribe(l: Listener) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useMeters(): Meters | null {
  return useSyncExternalStore(subscribe, () => current);
}

export function useMetersConnected(): boolean {
  return useSyncExternalStore(subscribe, () => connected);
}
