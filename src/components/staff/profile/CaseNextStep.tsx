"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";

import type { CaseNextActionReceipt, StudentCaseQueueRow } from "@/lib/platform-student-case-queue-contract";
import type { QueueTask } from "@/lib/v3/task-queue";

import { ClampedText } from "../blocks/ClampedText";
import { DueWord } from "../blocks/DueWord";
import { AgentNextStep } from "./AgentNextStep";
import { dueWordOf, queueDue } from "../queue/due-bucket";
import { useAnchoredPopover } from "../queue/useAnchoredPopover";
import type { AgentSuggestion } from "@/lib/agent-suggestions-contract";

import { NextStepEditor } from "../students/NextStepEditor";
import type { NextStepAccess } from "../students/students-queue-view";

/** Текстовая кнопка факта: 44 px по высоте, подчёркнута — без красного она остаётся действием. */
const FACT_ACTION = "inline-flex min-h-11 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg";

/**
 * «Следующий шаг» в строке фактов дела: текст и срок, а «Изменить» открывает
 * тот же редактор, что в «Быстром просмотре» (#1059), в окне у своей кнопки
 * (popover API — верхний слой, прокрутка его не обрежет). Права — те же:
 * `nextStepAccess`; запись проверяет `set_case_next_action_v1`. После
 * сохранения строка берёт квитанцию сервера, а страница перечитывается.
 *
 * Без строки очереди (`row === null`) версии для записи нет: шаг показан из
 * самого дела, без срока и без редактора — «нет чтения — нет числа».
 *
 * Шаг не записан, но у дела есть открытая задача: называем ближайшую по сроку
 * (порядок «Задач») со ссылкой и её сроком, а не «Шаг не задан» — как у лида.
 */
export function CaseNextStep({
  row: initialRow,
  fallbackStep,
  openTasks,
  access,
  today,
  nowIso,
  requestId,
  agent,
}: Readonly<{
  row: StudentCaseQueueRow | null;
  fallbackStep: string | null;
  /** Открытые задачи дела по сроку; пусто — нет или не прочитаны. */
  openTasks: readonly QueueTask[];
  access: NextStepAccess;
  today: string;
  nowIso: string;
  requestId: string;
  /**
   * «Предложить шаг» (миграция 383): предложение агента, его направление и страна дела для выбора агента-куратора, id запроса
   * для кнопки. Нет поля — кнопки и строки нет (чтение не сделано или дело без строки очереди).
   */
  agent?: Readonly<{ suggestion: AgentSuggestion | null; suggestionUnread: boolean; studentCaseId: string; requestId: string }> | null;
}>) {
  const router = useRouter();
  const titleId = useId();
  const popover = useAnchoredPopover("start");
  const [row, setRow] = useState(initialRow);
  // Страница перечитала дело (своё сохранение или чужое): новая версия побеждает местную копию.
  const [seenVersion, setSeenVersion] = useState(initialRow?.admissionsVersion ?? null);
  if ((initialRow?.admissionsVersion ?? null) !== seenVersion) {
    setSeenVersion(initialRow?.admissionsVersion ?? null);
    setRow(initialRow);
  }
  const step = row ? row.nextAction : fallbackStep;
  const openTask = step ? null : openTasks[0] ?? null;
  const active = row ? row.state === "active" : true;
  const dueOf = row?.nextAction && row.nextActionDueOn ? { dueOn: row.nextActionDueOn, dueAt: null }
    : openTask && (openTask.dueOn || openTask.dueAt) ? { dueOn: openTask.dueOn, dueAt: openTask.dueAt } : null;
  const due = dueOf ? queueDue(dueOf, new Date(nowIso), active) : null;
  // Срок словом (`DueWord`, Э1.3).
  const dueWord = due && dueOf ? dueWordOf(dueOf, new Date(nowIso), active) : null;
  const editable = row !== null && access.kind === "edit";

  // Окно открылось — фокус в поле шага; закрылось — браузер вернёт его на «Изменить».
  useEffect(() => {
    const element = document.getElementById(popover.popoverId);
    if (!element) return;
    const onToggle = (event: Event) => {
      if ((event as ToggleEvent).newState === "open") element.querySelector<HTMLTextAreaElement>("textarea")?.focus();
    };
    element.addEventListener("toggle", onToggle);
    return () => element.removeEventListener("toggle", onToggle);
  }, [popover.popoverId]);

  function onSaved(receipt: CaseNextActionReceipt) {
    setRow((current) => current && current.studentCaseId === receipt.studentCaseId ? {
      ...current,
      nextAction: receipt.nextAction,
      nextActionDueOn: receipt.nextActionDueOn,
      admissionsVersion: receipt.admissionsVersion,
    } : current);
    setSeenVersion(receipt.admissionsVersion);
    router.refresh();
  }

  return (
    <>
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 t-body-compact text-fg" data-testid="v3-case-next-step">
        {step ? <ClampedText text={step} /> : openTask ? (
          <span className="min-w-0 [overflow-wrap:anywhere]" data-testid="v3-case-next-task">
            <Link href={`/tasks?task=${encodeURIComponent(openTask.id)}&kind=case&case=${encodeURIComponent(openTask.studentCaseId ?? "")}`}
              className="-my-3 inline-flex min-h-11 items-center text-fg underline underline-offset-4 hover:text-fg-2">{openTask.title}</Link>
            <span className="text-fg-2"> · открытая задача{openTasks.length > 1 ? ` и ещё ${openTasks.length - 1}` : ""}</span>
          </span>
        ) : <span className="text-fg-2">Шаг не задан</span>}
        {due ? (
          <span className="text-fg-2">
            <time dateTime={due.dateTime} className="font-mono tabular-nums">{due.text}</time>
            {dueWord ? <> <DueWord view={dueWord} /></> : null}
          </span>
        ) : null}
        {editable ? (
          <button id={popover.triggerId} type="button" popoverTarget={popover.popoverId} style={popover.triggerStyle}
            aria-haspopup="dialog" className={FACT_ACTION}>
            {step ? "Изменить" : "Задать шаг"}
          </button>
        ) : null}
      </p>
      {agent && row ? (
        <AgentNextStep studentCaseId={agent.studentCaseId} noStep={!step} editable={editable} version={row.admissionsVersion}
          suggestion={agent.suggestion} unread={agent.suggestionUnread} today={today} requestId={agent.requestId}
          onAccepted={(receipt, decisionRequestId) => onSaved({
            studentCaseId: agent.studentCaseId, nextAction: receipt.nextAction, nextActionDueOn: receipt.nextActionDueOn,
            admissionsVersion: receipt.admissionsVersion, cleared: false, requestId: decisionRequestId, changedAt: new Date().toISOString(),
          })} />
      ) : null}
      {/* У дела в работе причина бывает одна — просмотр роли. Закрытое дело говорит то же, что «Быстрый просмотр»
          («Дело закрыто: шаг не меняется.»): шаг и срок — последние, а не живые. «Ожидает начала» уже названо в строке фактов. */}
      {access.kind === "read_only" && access.reason && (row?.state === "active" || row?.state === "closed")
        ? <p className="t-meta text-fg-2">{access.reason}</p> : null}
      {/* Окно встаёт от кнопки у поля страницы: на телефоне ширина — экран без полей 16 px с обеих сторон. */}
      {editable && row ? (
        <div id={popover.popoverId} popover="auto" style={popover.popoverStyle} role="dialog" aria-labelledby={titleId}
          className="v3-anchored w-[min(28rem,calc(100vw-2rem))] rounded-ctl border border-border bg-surface p-4 text-fg shadow-evo-lg">
          <h2 id={titleId} className="t-section text-fg">Следующий шаг</h2>
          <div className="mt-3">
            <NextStepEditor key={row.studentCaseId} row={row} today={today} requestId={requestId} onSaved={onSaved} />
          </div>
        </div>
      ) : null}
    </>
  );
}
