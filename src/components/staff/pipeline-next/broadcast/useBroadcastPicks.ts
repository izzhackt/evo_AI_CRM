"use client";

import { useCallback, useRef, useState } from "react";

import { readFunnelBroadcastEligibilityAction } from "@/lib/funnel-broadcast-actions";
import { noteStaleDeployment } from "@/lib/stale-deployment";

import { EMPTY_SELECTION, removeLead, requestFor, toggleColumn, toggleLead, type PickedLead, type RequestKey } from "./broadcast-model";

type Eligibility = Readonly<{ status: "loading" | "ready" | "failed"; ids: ReadonlySet<string> }>;
const NONE: ReadonlySet<string> = new Set();

/**
 * Режим выбора на доске: кому можно писать (читается при входе), кого выбрали, черновик и панель. Живёт над доской, поэтому выбор
 * переживает смену фильтров ссылками (перезагрузка страницы поиском его сбрасывает).
 */
export function useBroadcastPicks() {
  const [picking, setPicking] = useState(false);
  const [eligibility, setEligibility] = useState<Eligibility>({ status: "loading", ids: NONE });
  const [selection, setSelection] = useState(EMPTY_SELECTION);
  const [text, setText] = useState("");
  const [panelOpen, setPanelOpen] = useState(false);
  const request = useRef<RequestKey | null>(null);
  const latest = useRef(0);

  const retry = useCallback(async () => {
    const mine = ++latest.current;
    setEligibility({ status: "loading", ids: NONE });
    let ids: ReadonlySet<string> | null = null;
    try {
      const result = await readFunnelBroadcastEligibilityAction();
      if (result.ok) ids = new Set(result.value.leadIds);
    } catch (cause) { noteStaleDeployment(cause); }
    if (mine === latest.current) setEligibility(ids ? { status: "ready", ids } : { status: "failed", ids: NONE });
  }, []);

  return {
    picking, eligibility, selection, text, setText, panelOpen, retry,
    start: () => { setPicking(true); void retry(); },
    /** Выход из режима: выбор и черновик больше не нужны. */
    stop: () => {
      latest.current += 1;
      request.current = null;
      setPicking(false);
      setPanelOpen(false);
      setSelection(EMPTY_SELECTION);
      setText("");
    },
    toggle: (lead: PickedLead) => setSelection((now) => toggleLead(now, lead)),
    toggleColumn: (leads: readonly PickedLead[]) => setSelection((now) => toggleColumn(now, leads, eligibility.ids)),
    remove: (leadId: string) => setSelection((now) => removeLead(now, leadId)),
    clear: () => setSelection(EMPTY_SELECTION),
    openPanel: () => setPanelOpen(true),
    closePanel: () => setPanelOpen(false),
    requestId: (leadIds: readonly string[], body: string) => {
      request.current = requestFor(request.current, leadIds, body, () => crypto.randomUUID());
      return request.current.id;
    },
  };
}

export type BroadcastPicks = ReturnType<typeof useBroadcastPicks>;
