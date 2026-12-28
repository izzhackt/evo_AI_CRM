"use client";

import { useState } from "react";

import { useAgentsAction } from "@/components/staff/ai-agents/useAgentsAction";
import { setAiAgentEnabledAction } from "@/lib/platform-ai-agents-actions";

import type { HubRow } from "./hub-model";

/**
 * «Включён» в строке списка «Все агенты» (владелец 28.12.2026). Показ оптимистичный и возвращается на значение сервера,
 * если запись не прошла; «Сохранено» не пишется — отказ и предупреждение строка говорит словами (`notable`).
 */
export function useHubSwitch(row: Pick<HubRow, "key" | "enabled">) {
  const { state, pending, submit, ready } = useAgentsAction(setAiAgentEnabledAction);
  const [local, setLocal] = useState(row.enabled);
  const [server, setServer] = useState(row.enabled);
  if (server !== row.enabled) {
    setServer(row.enabled);
    setLocal(row.enabled);
  }
  const [handled, setHandled] = useState(state);
  if (handled !== state) {
    setHandled(state);
    if (state.status === "failed") setLocal(row.enabled);
  }
  const busy = !ready || pending;
  return {
    checked: local,
    busy,
    state,
    notable: state.status === "failed" || state.code !== null || (state.warnings?.length ?? 0) > 0,
    toggle(next: boolean) {
      if (busy) return;
      setLocal(next);
      submit({ key: row.key, enabled: next ? "true" : "false" });
    },
  } as const;
}
