"use client";

import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState, type ReactNode } from "react";

import type { DialOptions } from "@/lib/v3/telephony-dial";
import type { TodayBoard } from "@/lib/v3/today-team";
import { TODAY_BAND_WORDS, todayLines, todaySubject, type TodayLine, type TodayTaskLead } from "@/lib/v3/today-view";

import { UndoToast } from "../blocks/UndoToast";
import { useQueueKeyboard } from "../queue/useQueueKeyboard";
import { taskPanelHref } from "../tasks/TaskQueueList";
import type { TaskRowPermissions } from "../tasks/TaskQueueRow";
import { TaskTableProvider, type TaskTableValue } from "../tasks/next/TaskTableContext";
import { useRecentCompletions, useUndoToasts, type CompletionBand } from "../tasks/useRecentCompletions";
import { DialListHint } from "../telephony/DialButton";
import { TodayNumbers } from "./TodayNumbers";
import { TodayTable } from "./TodayTable";
import { openTodayView } from "./useTodayAddress";
import { useTodayView } from "./useTodayView";

const NOTHING_SELECTED: ReadonlySet<string> = new Set();

/**
 * Числа и список под ними. Списки всех людей уже на странице: вкладка и число только выбирают строки. Жизненный цикл один на всю
 * страницу: завершённая задача стоит на своём месте с «Отменить» 6 секунд, какой бы список ни был открыт, и клавиатура очереди
 * (↑/↓, j/k, Enter) идёт по видимым строкам.
 */
export function TodayDashboard({ board, today, nowIso, permissions, dial, taskLeads, empty }: Readonly<{
  board: TodayBoard;
  today: string;
  /** Момент чтения сервера: одинаковые сроки при рендере и гидрации. */
  nowIso: string;
  permissions: TaskRowPermissions;
  dial: DialOptions | null;
  taskLeads: Readonly<Record<string, TodayTaskLead>> | null;
  /** Что стоит на месте списка, когда в нём нет строк. */
  empty: ReactNode;
}>) {
  const router = useRouter();
  const { selection, counts, group } = useTodayView(board);
  const bands = useMemo<readonly CompletionBand<TodayLine>[]>(() => [{ key: "today", label: "Сегодня", count: null, danger: false, rows: todayLines(board, today) }], [board, today]);
  const { recent, message, announce, undo, completed, shown, hold } = useRecentCompletions(bands);
  const toasts = useUndoToasts(recent, undo);
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const setError = useCallback((key: string, text: string | null) => setErrors((current) => {
    const next = { ...current };
    if (text) next[key] = text; else delete next[key];
    return next;
  }), []);
  useQueueKeyboard({ openKey: null });

  const open = new Set(selection.lists.map((list) => list.key));
  const mine = shown[0].rows.filter((line) => open.has(line.list));
  const lines = group ? mine.filter((line) => line.item.band === group) : mine;
  const unassigned = selection.lists.find((list) => list.unassigned)?.unassigned ?? null;
  const extra = selection.lists.length > 1 || selection.who === selection.department?.section || unassigned ? "owner" : mine.some(({ key, item }) => item.assignHref ?? item.stage ?? taskLeads?.[key]?.stage) ? "stage" : null;
  const onCompleted: TaskTableValue["onCompleted"] = (task, completion) => {
    const index = bands[0].rows.findIndex((line) => line.key === task.key);
    if (index >= 0) completed(bands[0].rows[index], bands[0], index, completion);
  };

  return (
    <TaskTableProvider value={{
      nowIso, open: true, permissions, recent, selection: null, selectable: NOTHING_SELECTED, dial, errors, setError, announce, onCompleted,
      panelHref: (task, move) => taskPanelHref({}, task, move), navigate: (href) => router.push(href),
    }}>
      <p role="status" aria-live="polite" className="sr-only">{message}</p>
      {/* Одно описание на все кнопки «Позвонить» страницы: читалка не повторяет его в каждой строке. */}
      {dial?.status === "ready" ? <DialListHint /> : null}
      <div className="@container grid min-w-0 gap-4" data-today-queue="">
        <TodayNumbers bands={board.bands} counts={counts} group={group} onSelect={(band) => openTodayView(selection.who, band)} />
        {lines.length ? (
          <TodayTable
            key={`${selection.who}:${group}`}
            label={group ? TODAY_BAND_WORDS[group].full ?? TODAY_BAND_WORDS[group].label : "Все строки"}
            subject={todaySubject(board, selection)}
            lines={lines}
            leads={taskLeads}
            group={group}
            extra={extra}
            cells={board.bands.length}
            total={group ? counts[group] : Object.values(counts).reduce<number | null>((sum, count) => (sum === null || count === null ? null : sum + count), 0)}
            rest={selection.lists.length === 1 ? unassigned : null}
          />
        ) : empty}
      </div>
      <UndoToast items={toasts} onHold={hold} />
    </TaskTableProvider>
  );
}
