"use client";

import { taskIsOpen, type QueueTask } from "@/lib/v3/task-queue";

import { singleClick } from "../../queue/single-click";
import { DialButton } from "../../telephony/DialButton";
import { taskRowAbilities } from "../TaskQueueRow";
import { CaseComplete } from "./CaseComplete";
import { TaskMenu } from "./TaskMenu";
import { useTaskTable } from "./TaskTableContext";
import type { TaskLead } from "./task-table-model";
import { useTaskQuickCommands } from "./useTaskQuickCommands";

/**
 * Кнопки строки: «Позвонить» (у звонка — словом, у другого дела с клиентом — трубка), «Готово» и «⋯». Закрытую задачу «Вернуть»
 * снова открывает. Кому что можно, решает база; здесь только то, что она примет (`taskRowAbilities`).
 */
export function TaskLineActions({ task, client, call, person }: Readonly<{
  task: QueueTask;
  client: TaskLead | null;
  call: boolean;
  /** Карточка клиента или дело студента. */
  person: string | null;
}>) {
  const table = useTaskTable();
  const commands = useTaskQuickCommands(task);
  const open = taskIsOpen(task.status);
  const can = taskRowAbilities(task, table.permissions, true, new Date(table.nowIso));
  const dial = open && client && table.dial?.status === "ready" ? table.dial : null;
  // Закрытую задачу по студенту возвращаем только на базе, которая это умеет (миграция 516).
  const act = can.complete && (open || task.kind !== "case" || table.permissions.caseReopen !== false);
  const links = [
    { label: "Открыть задачу", href: table.panelHref(task) },
    ...(person ? [{ label: task.kind === "case" ? "Открыть дело" : "Карточка клиента", href: person }] : []),
  ];
  return (
    <>
      {dial && client?.leadId ? <DialButton leadId={client.leadId} mapped={dial.mapped} variant={call ? "action" : "row"} look={call ? "line" : null} subject={client.name} sharedHint /> : null}
      {!act ? null : task.kind === "case" && open ? <CaseComplete task={task} word="Готово" /> : (
        <button type="button" data-task-complete="" aria-disabled={commands.pending || undefined} onClick={singleClick(() => void (open ? commands.complete() : commands.reopen()))}
          aria-label={`${open ? "Готово" : "Вернуть"}: ${client ? `${client.name}, ` : ""}${task.title}`} className="v3-row-button t-label">
          {open ? "Готово" : "Вернуть"}
        </button>
      )}
      <TaskMenu task={task} links={links} />
    </>
  );
}
