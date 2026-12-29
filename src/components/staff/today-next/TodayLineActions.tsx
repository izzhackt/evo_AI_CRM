"use client";

import type { QueueTask } from "@/lib/v3/task-queue";
import type { TodayTaskLead } from "@/lib/v3/today-view";

import { CaseComplete } from "../tasks/next/CaseComplete";
import { TaskCompleteControl } from "../tasks/next/TaskCompleteControl";
import { TaskActionsCell } from "../tasks/next/TaskRowCells";
import { useTaskTable } from "../tasks/next/TaskTableContext";
import { DialButton } from "../telephony/DialButton";

/** Действия строки под мышкой и с клавиатуры — те же, что в «Задачах»: завершить, позвонить, «⋯». У лида — только позвонить. */
export function TodayLineActions({ task, lead, dialLeadId, name, complete }: Readonly<{
  task: QueueTask | null;
  lead: TodayTaskLead | null;
  /** Кому звонить у строки без задачи; null — набор закрыт или номера нет. */
  dialLeadId: string | null;
  name: string;
  /** Может ли смотрящий завершить эту задачу (`taskRowAbilities`). */
  complete: boolean;
}>) {
  const { dial } = useTaskTable();
  if (!task) return dialLeadId && dial?.status === "ready" ? <DialButton leadId={dialLeadId} mapped={dial.mapped} variant="row" subject={name} sharedHint /> : null;
  const row = { key: task.key, task, lead, dueSort: 0, search: "" };
  return (
    <>
      {!complete ? null : task.kind === "case" ? <CaseComplete task={task} /> : <TaskCompleteControl row={row} />}
      <TaskActionsCell row={row} />
    </>
  );
}
