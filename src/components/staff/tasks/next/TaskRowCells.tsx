"use client";

import { DueWord } from "../../blocks/DueWord";
import { dueWordOf, queueDue } from "../../queue/due-bucket";
import { DialButton } from "../../telephony/DialButton";
import { TaskMenu } from "./TaskMenu";
import { useTaskTable } from "./TaskTableContext";
import type { TaskRow } from "./task-table-model";

/** Срок: моноширинная дата и слово рядом в одной строке («прошёл 3 дн» красным, «сегодня»); у завершённых — только дата (подпись «Срок» даёт колонка). Без срока — так и сказано. */
export function TaskDueCell({ row }: Readonly<{ row: TaskRow }>) {
  const table = useTaskTable();
  const now = new Date(table.nowIso);
  const due = queueDue(row.task, now, table.open);
  if (!due) return <span className="t-body-compact text-fg-3">Без срока</span>;
  const word = table.recent[row.key] ? null : dueWordOf(row.task, now, table.open);
  return (
    <div className="flex items-center justify-end gap-x-2 whitespace-nowrap t-body-compact md:justify-start">
      <time dateTime={due.dateTime} className="whitespace-nowrap font-mono tabular-nums text-fg">{due.text}</time>
      {word ? <DueWord view={word} /> : null}
    </div>
  );
}

export function TaskAssigneeCell({ row }: Readonly<{ row: TaskRow }>) {
  const name = row.task.assigneeDisplayName;
  return (
    <span className="block min-w-0 truncate t-body-compact text-fg-2" title={name}>{name}</span>
  );
}

/** «Позвонить» (только пока база открыла набор этому сотруднику и у задачи есть клиент) и «⋯» (`TaskMenu`). */
export function TaskActionsCell({ row }: Readonly<{ row: TaskRow }>) {
  const table = useTaskTable();
  const { task, lead } = row;
  const done = Boolean(table.recent[task.key]);
  const dial = lead?.leadId && table.dial?.status === "ready" && table.open && !done ? { leadId: lead.leadId, mapped: table.dial.mapped, name: lead.name } : null;
  return (
    <div className="relative z-0 flex justify-end">
      {dial ? <DialButton leadId={dial.leadId} mapped={dial.mapped} variant="row" subject={dial.name} sharedHint /> : null}
      {done ? null : <TaskMenu task={task} />}
    </div>
  );
}
