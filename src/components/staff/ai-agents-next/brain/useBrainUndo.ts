"use client";

import { createContext, useContext, useEffect, useState } from "react";

import type { UndoToastItem } from "@/components/staff/blocks/UndoToast";
import type { AiBrainReaderKey, AiBrainSwitchState } from "@/lib/ai-agents/brain";
import { setAiAgentBrainAction } from "@/lib/platform-ai-agents-actions";
import { AI_AGENTS_IDLE } from "@/lib/v3/ai-agents-view";

/** Сколько держится «Отменить», как у завершённой задачи. */
const UNDO_MS = 6000;

/** Что только что переключили; `what` — словами: «папку «Файлы»», ««Прайс курсов»». */
export type BrainChange = Readonly<{ reader: AiBrainReaderKey; kind: AiBrainSwitchState["kind"]; ref: string; visible: boolean; what: string }>;

/** Сюда переключатель говорит, что запись прошла. */
export const BrainChanged = createContext<(change: BrainChange) => void>(() => undefined);
export const useBrainChanged = () => useContext(BrainChanged);

type Last = Readonly<{ change: BrainChange; pending: boolean; error: string | null }>;

/** Плашка «что изменилось» с «Отменить»: одна, про последнее нажатие. Пока на ней указатель или фокус, срок не идёт. */
export function useBrainUndo() {
  const [last, setLast] = useState<Last | null>(null);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!last || last.pending || held) return;
    const timer = window.setTimeout(() => setLast(null), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [last, held]);

  async function undo({ change }: Last) {
    setLast({ change, pending: true, error: null });
    const form = new FormData();
    const fields = { request_id: crypto.randomUUID(), key: change.reader, kind: change.kind, ref: change.ref, visible: String(!change.visible) };
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    const answer = await setAiAgentBrainAction(AI_AGENTS_IDLE, form).catch(() => null);
    // Пока шёл ответ, могли переключить другое: его плашку ответ на прежнюю отмену не трогает.
    setLast((now) => (now?.change !== change ? now : answer?.status === "saved" ? null : { change, pending: false, error: answer?.message ?? "Не удалось отменить. Переключите сами." }));
  }
  const message = last ? `Агент ${last.change.visible ? "снова видит" : "больше не видит"} ${last.change.what}.` : "";
  const items: readonly UndoToastItem[] = last ? [{ key: `${last.change.kind}:${last.change.ref}`, message, pending: last.pending, error: last.error, focus: false, onUndo: () => void undo(last) }] : [];
  return { items, message, hold: setHeld, changed: (change: BrainChange) => setLast({ change, pending: false, error: null }) } as const;
}
