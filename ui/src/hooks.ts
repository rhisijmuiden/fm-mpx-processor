import { useEffect, useState } from "react";
import { get } from "./api";

/** Poll a GET endpoint while the component is mounted and the tab is visible. */
export function usePoll<T>(path: string, ms: number): T | null {
  const [data, setData] = useState<T | null>(null);
  useEffect(() => {
    let alive = true;
    let busy = false;
    const tick = () => {
      if (busy || document.hidden) return;
      busy = true;
      get<T>(path)
        .then((d) => alive && setData(d))
        .catch(() => {})
        .finally(() => (busy = false));
    };
    tick();
    const id = setInterval(tick, ms);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [path, ms]);
  return data;
}

/** Re-render at a fixed rate (for canvases that read shared history). */
export function useTick(ms: number): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setN((x) => x + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
  return n;
}
