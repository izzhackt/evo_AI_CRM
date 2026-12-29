"use client";

import { useState } from "react";

import type { QueueTask } from "@/lib/v3/task-queue";

import type { RecentCompletion } from "../TaskQueueRow";

export type CallOutcome = "done" | "moved" | "skipped";
type Passed = Readonly<{ key: string; outcome: CallOutcome }>;

/**
 * Ход обзвона: кого обзваниваем (список на момент начала — обновление страницы его не тасует) и чем кончился каждый пройденный звонок.
 * Сама задача берётся свежей (`open`): её версия могла смениться. Клиента, чью задачу закрыли без нас (дозвонились из телефонии,
 * закрыл коллега), обзвон пропускает сам.
 */
export function useCallRun({ calls, open, recent, undo }: Readonly<{
  calls: readonly QueueTask[];
  open: readonly QueueTask[];
  recent: Readonly<Record<string, RecentCompletion>>;
  undo: (completion: RecentCompletion) => Promise<string | null>;
}>) {
  const [queue] = useState(calls);
  const [passed, setPassed] = useState<readonly Passed[]>([]);
  const [undoing, setUndoing] = useState<Readonly<{ key: string; error: string | null }> | null>(null);

  const alive = (key: string) => (recent[key] ? null : open.find((row) => row.key === key) ?? null);
  const index = queue.findIndex(({ key }) => !passed.some((entry) => entry.key === key) && alive(key));
  const previous = passed.at(-1);
  const undoable = previous?.outcome === "done" ? recent[previous.key] : undefined;

  function undoLast(completion: RecentCompletion) {
    const { key } = completion.task;
    setUndoing({ key, error: null });
    void undo(completion).then((error) => {
      setUndoing(error ? { key, error } : null);
      if (!error) setPassed((current) => current.filter((entry) => entry.key !== key));
    });
  }

  return {
    total: queue.length,
    /** Сколько клиентов уже позади. */
    position: index < 0 ? queue.length : index,
    task: index < 0 ? null : alive(queue[index].key),
    count: (outcome: CallOutcome) => passed.filter((entry) => entry.outcome === outcome).length,
    next: (key: string, outcome: CallOutcome) => setPassed((current) => [...current.filter((entry) => entry.key !== key), { key, outcome }]),
    /** Последнее «Готово», пока его ещё можно отменить: обзвон возвращается к этому клиенту. */
    last: undoable && !undoable.expired ? {
      task: undoable.task,
      pending: undoing?.key === undoable.task.key && undoing.error === null,
      error: undoing?.key === undoable.task.key ? undoing.error : null,
      onUndo: () => undoLast(undoable),
    } : null,
  };
}
