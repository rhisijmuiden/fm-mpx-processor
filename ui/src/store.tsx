import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { get, patch } from "./api";
import type { Config, Info, Section, Status } from "./types";

export type ToastKind = "ok" | "warn" | "err";
interface Toast { id: number; kind: ToastKind; text: string }

interface AppCtx {
  user: string;
  info: Info | null;
  config: Config | null;
  status: Status | null;
  setConfig: (c: Config) => void;
  savePatch: (p: Partial<Record<Section, unknown>>) => Promise<boolean>;
  toast: (text: string, kind?: ToastKind) => void;
  logout: () => void;
}

const Ctx = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("no app context");
  return c;
}

export function AppProvider({ user, onLogout, children }: { user: string; onLogout: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  const [info, setInfo] = useState<Info | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const toast = useCallback((text: string, kind: ToastKind = "ok") => {
    const id = nextId.current++;
    setToasts((ts) => [...ts, { id, kind, text }]);
    setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== id)), kind === "err" ? 7000 : 3500);
  }, []);

  useEffect(() => {
    get<Info>("/api/info").then(setInfo).catch(() => {});
    get<Config>("/api/config").then(setConfig).catch((e) => toast(String(e.message), "err"));
  }, [toast]);

  useEffect(() => {
    let alive = true;
    const poll = () =>
      get<Status>("/api/status")
        .then((s) => alive && setStatus(s))
        .catch(() => alive && setStatus(null));
    poll();
    const id = setInterval(poll, 2000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  const savePatch = useCallback(
    async (p: Partial<Record<Section, unknown>>) => {
      try {
        const r = await patch<{ config: Config; adjusted: string[]; notice?: string }>("/api/config", p);
        setConfig(r.config);
        if (r.adjusted.length) toast(`${r.notice ?? t("toast.adjusted")} (${r.adjusted.join(", ")})`, "warn");
        return true;
      } catch (e) {
        toast(t("toast.save_failed", { error: (e as Error).message }), "err");
        return false;
      }
    },
    [t, toast],
  );

  const value = useMemo(
    () => ({ user, info, config, status, setConfig, savePatch, toast, logout: onLogout }),
    [user, info, config, status, savePatch, toast, onLogout],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((x) => (
          <div key={x.id} className={`toast ${x.kind}`}>{x.text}</div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

// ------------------------------------------------------------------ drafts

/** Immutable set of a dotted path ("multiband.bands.2.ratio"). */
export function setPath<T>(obj: T, path: string, value: unknown): T {
  const keys = path.split(".");
  const root: any = Array.isArray(obj) ? [...(obj as any)] : { ...(obj as any) };
  let cur = root;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i];
    const next = cur[k];
    cur[k] = Array.isArray(next) ? [...next] : { ...next };
    cur = cur[k];
  }
  cur[keys[keys.length - 1]] = value;
  return root;
}

const LIVE_KEY = "pilot.live";
function loadLive(): boolean {
  try {
    return localStorage.getItem(LIVE_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Local, editable copy of one or more config sections. Changes are sent as a
 * JSON merge patch when the user presses Apply, or automatically when "live" is on.
 */
export function useDraft<S extends Section>(sections: S[]) {
  const { config, savePatch } = useApp();
  const pick = useCallback(
    (c: Config | null) => (c ? (Object.fromEntries(sections.map((s) => [s, c[s]])) as Pick<Config, S>) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sections.join(",")],
  );
  const [draft, setDraft] = useState<Pick<Config, S> | null>(() => pick(config));
  const [base, setBase] = useState<Pick<Config, S> | null>(() => pick(config));
  const [saving, setSaving] = useState(false);
  const [live, setLiveState] = useState(loadLive);
  const timer = useRef<number | undefined>(undefined);

  // Follow the server config when it changes; keep the user's edits if there are any.
  const baseRef = useRef(base);
  useEffect(() => {
    const next = pick(config);
    const prev = baseRef.current;
    baseRef.current = next;
    setBase(next);
    setDraft((d) => (d === null || JSON.stringify(d) === JSON.stringify(prev) ? next : d));
  }, [config, pick]);

  const dirtySections = useMemo(
    () => (draft && base ? sections.filter((s) => JSON.stringify(draft[s]) !== JSON.stringify(base[s])) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [draft, base],
  );

  const apply = useCallback(async () => {
    if (!draft || !dirtySections.length) return;
    setSaving(true);
    const p = Object.fromEntries(dirtySections.map((s) => [s, draft[s]]));
    await savePatch(p);
    setSaving(false);
  }, [draft, dirtySections, savePatch]);

  const revert = useCallback(() => setDraft(base), [base]);

  const set = useCallback((path: string, value: unknown) => {
    setDraft((d) => (d ? setPath(d, path, value) : d));
  }, []);

  useEffect(() => {
    if (!live || !dirtySections.length) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(apply, 350);
    return () => window.clearTimeout(timer.current);
  }, [live, dirtySections, apply]);

  const setLive = (v: boolean) => {
    setLiveState(v);
    try {
      localStorage.setItem(LIVE_KEY, v ? "1" : "0");
    } catch {
      /* ignore */
    }
  };

  return { draft, set, dirty: dirtySections.length > 0, apply, revert, saving, live, setLive };
}
