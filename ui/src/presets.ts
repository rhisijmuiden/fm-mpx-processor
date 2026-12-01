// Presets with their stored settings, so the UI can tell which one is on air.
import { useCallback, useEffect, useState } from "react";
import { get, post } from "./api";
import { useApp } from "./store";
import type { Config, Preset } from "./types";

export interface PresetFull extends Preset { processing: Config["processing"] | null }

/** Deep compare with a small tolerance for floats; bypass is not part of a sound. */
function same(a: unknown, b: unknown, key = ""): boolean {
  if (key === "bypass") return true;
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-6;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a as object);
    return ka.every((k) => same((a as any)[k], (b as any)[k], k));
  }
  return a === b;
}

export function matchPreset(list: PresetFull[], p: Config["processing"] | undefined): string | null {
  if (!p) return null;
  return list.find((x) => x.processing && same(x.processing, p))?.name ?? null;
}

export function usePresets() {
  const { config, setConfig, toast } = useApp();
  const [list, setList] = useState<PresetFull[]>([]);
  const load = useCallback(async () => {
    try {
      const r = await get<{ presets: Preset[] }>("/api/presets");
      const full = await Promise.all(
        r.presets.map((p) =>
          get<{ processing: Config["processing"] }>(`/api/presets/${encodeURIComponent(p.name)}`)
            .then((x) => ({ ...p, processing: x.processing }))
            .catch(() => ({ ...p, processing: null })),
        ),
      );
      setList(full);
    } catch {
      /* not logged in or offline */
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const apply = useCallback(
    async (name: string, msg?: string) => {
      try {
        const r = await post<{ config: Config }>(`/api/presets/${encodeURIComponent(name)}/apply`);
        setConfig(r.config);
        if (msg) toast(msg);
        return true;
      } catch (e) {
        toast((e as Error).message, "err");
        return false;
      }
    },
    [setConfig, toast],
  );

  return { list, active: matchPreset(list, config?.processing), apply, reload: load };
}
