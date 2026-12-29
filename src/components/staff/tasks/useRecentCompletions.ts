"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { mutateStaffTaskAction } from "@/lib/platform-staff-task-actions";

import type { UndoToastItem } from "../blocks/UndoToast";
import { isRendered, queueFocusAfterRemoval } from "../queue/queue-navigation";
import { STAFF_ERROR_COPY, staffStatusForm } from "./task-commands";
import type { RecentCompletion } from "./TaskQueueRow";
import { resumedUndoDeadline } from "./undo-deadline";

/** Сколько держится «Отменить» у завершённой строки до обновления списка. */
export const TASK_UNDO_MS = 6000;

/** Группа очереди с завершаемыми строками: у «Задач» строка — задача, у «Сегодня» — строка очереди. */
export type CompletionBand<Row extends Readonly<{ key: string }>> = Readonly<{
  key: string;
  label: string;
  count: number | null;
  danger: boolean;
  rows: readonly Row[];
}>;

/**
 * `expiresAt` — свой срок «Отменить» у каждой строки (мс, `Date.now()`);
 * `completedAt` — когда строка завершена: пауза (`hold`) сдвигает срок только
 * на время, прошедшее после завершения.
 */
export type RecentEntry<Row> = Readonly<RecentCompletion & { row: Row; band: string; index: number; label: string; danger: boolean; expiresAt: number; completedAt: number }>;

/**
 * Фокус на «Отменить», срок которого вышел (`expiring`), переходит на соседнюю
 * остающуюся строку — не на страницу: кнопка исчезает сейчас, строка — с
 * обновлением списка. `gone` — все строки, которые уйдут с обновлением.
 * «Отменить» стоит не в строке, а в верхнем слое (UndoToast): её строку
 * называет `data-undo-row`.
 */
function keepFocusInList(gone: ReadonlySet<string>, expiring: ReadonlySet<string>) {
  const active = document.activeElement;
  const undo = active instanceof HTMLElement && active.matches("[data-queue-undo]") ? active : null;
  const rows = [...document.querySelectorAll<HTMLElement>("[data-queue-row]")].filter(isRendered);
  const row = undo ? rows.find((element) => element.dataset.queueRow === undo.dataset.undoRow) ?? null : null;
  const current = row?.dataset.queueRow;
  if (!row || !current || !expiring.has(current)) return;
  const target = queueFocusAfterRemoval(rows.map((element) => element.dataset.queueRow ?? ""), current, gone);
  // Остающихся строк нет — фокус остаётся в своей строке, на её названии.
  (rows.find((element) => element.dataset.queueRow === target) ?? row).querySelector<HTMLElement>("[data-queue-open]")?.focus();
}

function withoutKey<Row>(recent: Readonly<Record<string, RecentEntry<Row>>>, key: string) {
  return Object.fromEntries(Object.entries(recent).filter(([entry]) => entry !== key));
}

/**
 * Завершение на месте (круг строки задачи) с «Отменить» — общее для «Задач»
 * и «Сегодня». Недавно завершённая рабочая задача остаётся на своём месте
 * около 6 секунд с «Отменить» — даже если список за это время обновился — и
 * только потом исчезает вместе с обновлением. Ключ строки — ключ задачи
 * (`staff:<id>`): по нему и `data-queue-row` работает возврат фокуса.
 */
export function useRecentCompletions<Row extends Readonly<{ key: string }>>(bands: readonly CompletionBand<Row>[]) {
  const router = useRouter();
  const [recent, setRecent] = useState<Readonly<Record<string, RecentEntry<Row>>>>({});
  const [message, setMessage] = useState("");
  const [seenBands, setSeenBands] = useState(bands);
  // Пауза сроков «Отменить» (UndoToast): пока фокус или указатель
  // на строке «Отменить», срок не идёт. `heldSince` — начало паузы, мс.
  const [held, setHeld] = useState(false);
  const heldSince = useRef<number | null>(null);

  // Истёкшая отмена держит строку «завершённой», пока обновлённый список
  // сервера её не уберёт: без мигания обратно в открытую задачу.
  if (seenBands !== bands) {
    setSeenBands(bands);
    const serverKeys = new Set(bands.flatMap((band) => band.rows.map((row) => row.key)));
    setRecent((current) => Object.fromEntries(Object.entries(current).filter(([key, entry]) => !entry.expired || serverKeys.has(key))));
  }

  // У каждой отмены свой срок: обновление списка и завершение другой задачи
  // его не продлевают. Таймер ждёт ближайший срок.
  useEffect(() => {
    const live = Object.values(recent).filter((entry) => !entry.expired);
    if (!live.length || held) return;
    const timer = window.setTimeout(() => {
      const now = Date.now();
      // Уйдут все недавно завершённые строки — и те, чьё «Отменить» ещё идёт.
      keepFocusInList(new Set(Object.keys(recent)), new Set(live.filter((entry) => entry.expiresAt <= now).map((entry) => entry.task.key)));
      setRecent((current) => Object.fromEntries(Object.entries(current).map(([key, entry]) =>
        [key, entry.expired || entry.expiresAt > now ? entry : { ...entry, expired: true }])));
      router.refresh();
    }, Math.max(0, Math.min(...live.map((entry) => entry.expiresAt)) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [recent, router, held]);

  /**
   * Пауза и продолжение сроков «Отменить» (WCAG 2.2.1): строка «Отменить»
   * (UndoToast «Задач» и «Сегодня») держит паузу, пока в ней фокус или
   * указатель. Каждый срок сдвигается на время паузы после своего завершения
   * (`resumedUndoDeadline`).
   */
  const hold = useCallback((next: boolean) => {
    if (next) {
      if (heldSince.current !== null) return;
      heldSince.current = Date.now();
      setHeld(true);
      return;
    }
    const since = heldSince.current;
    if (since === null) return;
    heldSince.current = null;
    const now = Date.now();
    setRecent((current) => Object.fromEntries(Object.entries(current).map(([key, entry]) =>
      [key, entry.expired ? entry : { ...entry, expiresAt: resumedUndoDeadline(entry, since, now) }])));
    setHeld(false);
  }, []);

  const announce = useCallback((text: string) => setMessage(text), []);

  const undo = useCallback(async (completion: RecentCompletion): Promise<string | null> => {
    try {
      const state = await mutateStaffTaskAction(
        { status: "idle", requestId: crypto.randomUUID(), taskId: null, version: null },
        staffStatusForm({ id: completion.task.id, version: completion.version }, completion.previousStatus),
      );
      if (state.status !== "saved") return STAFF_ERROR_COPY[state.status] ?? "Не удалось отменить. Обновите страницу.";
      setRecent((current) => withoutKey(current, completion.task.key));
      setMessage(`Завершение задачи «${completion.task.title}» отменено.`);
      router.refresh();
      return null;
    } catch {
      return "Не удалось отменить. Обновите страницу.";
    }
  }, [router]);

  const completed = useCallback((row: Row, band: CompletionBand<Row>, index: number, completion: RecentCompletion) => {
    const completedAt = Date.now();
    const expiresAt = Date.now() + TASK_UNDO_MS;
    setRecent((current) => ({
      ...current,
      [row.key]: { ...completion, row, band: band.key, index, label: band.label, danger: band.danger, expired: false, expiresAt, completedAt },
    }));
  }, []);

  // Строка, завершённая за последние секунды, стоит на прежнем месте, даже
  // если обновлённый список сервера её уже не содержит.
  const shown: CompletionBand<Row>[] = bands.map((band) => {
    const rows = [...band.rows];
    for (const entry of Object.values(recent)) {
      if (!entry.expired && entry.band === band.key && !rows.some((row) => row.key === entry.row.key)) {
        rows.splice(Math.min(entry.index, rows.length), 0, entry.row);
      }
    }
    return { ...band, rows };
  });
  for (const entry of Object.values(recent)) {
    if (!entry.expired && !shown.some((band) => band.key === entry.band)) {
      shown.push({ key: entry.band, label: entry.label, count: null, danger: entry.danger, rows: [entry.row] });
    }
  }

  return { recent, message, announce, undo, completed, shown, hold };
}

/**
 * «Отменить» недавно завершённых задач строкой в верхнем слое (UndoToast,
 * Э1.3) — одна у «Задач» и «Сегодня». Ответ сервера ждут и ошибку показывают
 * в строке UndoToast. Состояние принадлежит одному завершению
 * (`completedAt`): при новом завершении той же задачи прежняя ошибка не
 * всплывает. После отмены фокус — на кнопку завершения снова открытой задачи:
 * она возвращается в список с ответом сервера, а не сразу, поэтому её ждут.
 */
export function useUndoToasts<Row>(
  recent: Readonly<Record<string, RecentEntry<Row>>>,
  undo: (completion: RecentCompletion) => Promise<string | null>,
): UndoToastItem[] {
  const [undoState, setUndoState] = useState<Readonly<Record<string, Readonly<{ completedAt: number; pending: boolean; error: string | null }>>>>({});
  // Каждая удавшаяся отмена — новая запись: её кнопку ждут, пока строка не вернётся.
  const [returned, setReturned] = useState<Readonly<{ key: string }> | null>(null);
  const focused = useRef<typeof returned>(null);
  useEffect(() => {
    if (!returned || focused.current === returned) return;
    // Круг выполнения («Сегодня») или «Готово» («Задачи») — той копии строки, которую видно.
    const button = [...document.querySelectorAll<HTMLElement>(
      `[data-queue-row="${CSS.escape(returned.key)}"] :is(button[aria-label^="Завершить"], [data-task-complete])`)].find(isRendered);
    if (!button) return;
    focused.current = returned;
    // Человек уже занялся другим — фокус у него не отбираем.
    if (document.activeElement === document.body) button.focus();
  });
  return Object.values(recent).filter((entry) => !entry.expired).map((entry) => {
    const key = entry.task.key;
    const { completedAt } = entry;
    const state = undoState[key]?.completedAt === completedAt ? undoState[key] : undefined;
    return {
      key,
      message: `Задача «${entry.task.title}» завершена.`,
      pending: state?.pending ?? false,
      error: state?.error ?? null,
      focus: true,
      onUndo: () => {
        if (state?.pending) return;
        setUndoState((current) => ({ ...current, [key]: { completedAt, pending: true, error: null } }));
        void undo(entry).then((failure) => {
          if (!failure) setReturned({ key });
          setUndoState((current) => ({ ...current, [key]: { completedAt, pending: false, error: failure } }));
        });
      },
    };
  });
}
