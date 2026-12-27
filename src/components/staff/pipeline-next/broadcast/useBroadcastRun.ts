"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { controlFunnelBroadcastAction, readFunnelBroadcastStateAction, setFunnelBroadcastEnabledAction } from "@/lib/funnel-broadcast-actions";
import { isStaleDeployment, noteStaleDeployment } from "@/lib/stale-deployment";
import type { FunnelBroadcastControl, FunnelBroadcastResult, FunnelBroadcastState } from "@/lib/v3/funnel-broadcast-contract";

import { shownBroadcast } from "./broadcast-model";
import { ERROR_WORDS } from "./broadcast-words";

const POLL_MS = 15_000;
/** Какую законченную рассылку человек уже закрыл. */
const DISMISSED_KEY = "evo:funnel-broadcast-dismissed";

function readDismissed(): string | null {
  try { return window.localStorage.getItem(DISMISSED_KEY); } catch { return null; }
}
function writeDismissed(id: string) {
  try { window.localStorage.setItem(DISMISSED_KEY, id); } catch { /* хранилище закрыто: полоса вернётся после перезагрузки */ }
}

/** Состояние рассылки: чтение при открытии, при возврате в окно и раз в 15 с, пока идёт; пауза, стоп и выключатель (включить и выключить). */
export function useBroadcastRun(enabled: boolean) {
  const [state, setState] = useState<FunnelBroadcastState | null>(null);
  const [failed, setFailed] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    // Вкладка с прошлой сборки: опрос заведомо не дойдёт, ждём перезагрузки страницы.
    if (isStaleDeployment()) return;
    const mine = ++latest.current;
    let result: FunnelBroadcastResult<FunnelBroadcastState> | null = null;
    try { result = await readFunnelBroadcastStateAction(); } catch (cause) { noteStaleDeployment(cause); }
    if (mine !== latest.current) return;
    setFailed(!result?.ok);
    if (!result?.ok) return;
    const closed = readDismissed();
    if (closed) setDismissed(closed);
    setState(result.value);
  }, []);

  const running = state?.broadcast?.status === "running";
  useEffect(() => {
    if (!enabled) return;
    const reread = () => void refresh();
    const first = window.setTimeout(reread, 0);
    window.addEventListener("focus", reread);
    return () => { window.clearTimeout(first); window.removeEventListener("focus", reread); };
  }, [enabled, refresh]);
  useEffect(() => {
    if (!enabled || !running) return;
    const timer = window.setInterval(() => { if (document.visibilityState !== "hidden") void refresh(); }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [enabled, running, refresh]);

  const act = useCallback(async (call: () => Promise<FunnelBroadcastResult<null>>) => {
    setBusy(true);
    setError(null);
    try {
      const result = await call();
      if (!result.ok) setError(ERROR_WORDS[result.code]);
    } catch (cause) {
      if (!noteStaleDeployment(cause)) setError(ERROR_WORDS.unavailable);
    }
    await refresh();
    setBusy(false);
  }, [refresh]);

  const current = shownBroadcast(state?.broadcast, dismissed);
  const recipients = useMemo(() => new Map((current?.recipients ?? []).map((row) => [row.leadId, row])), [current]);
  return {
    state, failed, current, recipients, error, busy, refresh,
    control: (action: FunnelBroadcastControl) => {
      const broadcastId = state?.broadcast?.id;
      if (broadcastId) void act(() => controlFunnelBroadcastAction({ broadcastId, action }));
    },
    enable: () => void act(() => setFunnelBroadcastEnabledAction({ enabled: true })),
    disable: () => void act(() => setFunnelBroadcastEnabledAction({ enabled: false })),
    dismiss: () => {
      const id = state?.broadcast?.id;
      if (!id) return;
      writeDismissed(id);
      setDismissed(id);
    },
  };
}

export type BroadcastRun = ReturnType<typeof useBroadcastRun>;
