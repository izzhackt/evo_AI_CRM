"use client";

import { GraduationCapIcon, PhoneIcon, SparklesIcon, SquareCheckIcon, UserRoundIcon, type LucideIcon } from "lucide-react";
import type { MouseEvent } from "react";

import { IntentPrefetchLink } from "@/components/IntentPrefetchLink";
import { StatusBadge } from "@/components/kit";
import { INTERACTIVE, focusRecordOpener } from "@/components/kit/DataTableParts";
import { cn } from "@/lib/utils";
import type { TaskPile } from "@/lib/v3/task-piles";
import type { QueueTask } from "@/lib/v3/task-queue";
import { taskWhen, taskWords, type TaskSign } from "@/lib/v3/task-words";

import { DueWord } from "../../blocks/DueWord";
import { RowSelect } from "../../queue/Bulk";
import { shortPersonName } from "../../queue/person-name";
import { TaskLineActions } from "./TaskLineActions";
import { useTaskTable } from "./TaskTableContext";
import { SIGN_TONE } from "./pile-copy";
import type { TaskLead } from "./task-table-model";

const SIGN: Readonly<Record<TaskSign, LucideIcon>> = { call: PhoneIcon, lead: UserRoundIcon, case: GraduationCapIcon, agent: SparklesIcon, task: SquareCheckIcon };

/**
 * Нажатие по свободному месту строки — то же, что по имени. Кнопки, меню и поле результата строку не открывают; не открывает её и второй
 * щелчок двойного по «Готово»: кнопки под ним уже нет.
 */
function openRow(event: MouseEvent<HTMLLIElement>) {
  const target = event.target as HTMLElement;
  if (event.detail > 1 || !event.currentTarget.contains(target) || target.closest(`${INTERACTIVE},[popover]`)) return;
  focusRecordOpener(event.currentTarget);
  event.currentTarget.querySelector<HTMLElement>("[data-queue-open]")?.click();
}

/**
 * Строка задачи: значок, о ком, что сделать, срок, кто поставил или кому, кнопки. Задача ни о ком начинается со своего названия, и оно
 * занимает обе колонки: длинное обрезается, целиком — в подсказке и в панели. Колонки общие у всего списка (`subgrid` от `TaskList`).
 */
export function TaskLine({ task, client, pile, showAssignee }: Readonly<{
  task: QueueTask;
  client: TaskLead | null;
  /** Стопка, где строка лежит: её слово не повторяется. null — поиск по всем. */
  pile: TaskPile | null;
  /** «Поставил я» и «Вся команда»: чья задача. В «Моих» вместо этого — кто её поставил. */
  showAssignee: boolean;
}>) {
  const table = useTaskTable();
  const now = new Date(table.nowIso);
  const words = taskWords(task, client, now);
  const done = Boolean(table.recent[task.key]);
  const closed = task.status === "done" || task.status === "cancelled";
  const when = done ? null : taskWhen(task, now, closed ? "done" : pile);
  const Sign = SIGN[words.sign];
  const { selection } = table;
  const selectable = Boolean(selection && table.selectable.has(task.key) && !done);
  const error = table.errors[task.key];
  const marks = words.marks.map((mark) => (mark.warn ? <StatusBadge key={mark.key} label={mark.label} tone="warn" className="shrink-0" />
    : <span key={mark.key} className="shrink-0 t-meta text-fg-2">{mark.label}</span>));
  return (
    <li data-queue-row={task.key} data-kind={task.kind} onClick={openRow}
      className="v3-queue-row grid min-h-14 cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center border-t border-border px-5 py-1.5 first:border-t-0 hover:bg-surface-2 @3xl:col-span-full @3xl:grid-cols-subgrid @3xl:py-0">
      <span className="col-start-1 row-start-1 flex w-13 items-center">
        {selectable ? <span className={selection?.revealed ? "-ml-1" : "hidden"}><RowSelect label={task.title} checked={selection!.has(task.key)} onToggle={() => selection!.toggle(task.key)} /></span> : null}
        {selectable && selection?.revealed ? null : <span aria-hidden="true" className="v3-folder v3-task-sign grid size-9 place-items-center rounded-full" data-tone={SIGN_TONE[words.sign]}><Sign className="size-[17px]" /></span>}
      </span>
      <span className={cn("col-start-2 row-start-1 flex min-w-0 items-center gap-3 pr-4", !words.who && "@3xl:col-end-4")}>
        <IntentPrefetchLink href={table.panelHref(task)} scroll={false} data-queue-open="" title={words.who ? [words.who.name, words.sign === "call" ? client?.phone : null].filter(Boolean).join(", ") : [words.what, words.note].filter(Boolean).join(" — ")}
          className="flex min-h-11 min-w-0 items-center">
          <span className={cn("block min-w-0 truncate", done && "line-through")}>
            <span className={cn("t-item", done ? "text-fg-3" : "text-fg")}>{words.who?.name ?? words.what}</span>
            {words.sign === "call" && client?.phone ? <>{" "}<span className={cn("ml-1.5 t-body-compact tabular-nums", done ? "text-fg-3" : "text-fg-2")}>{client.phone}</span></> : null}
            {words.note ? <span className={cn("ml-2.5 t-body-compact", done ? "text-fg-3" : "text-fg-2")}>{words.note}</span> : null}
          </span>
        </IntentPrefetchLink>
        {words.who ? null : marks}
      </span>
      {words.who ? (
        <span className="col-start-2 row-start-2 flex min-w-0 items-center gap-3 pr-4 @3xl:col-start-3 @3xl:row-start-1">
          <span title={words.what} className={cn("min-w-0 truncate t-body-compact", done ? "text-fg-3 line-through" : "text-fg-2")}>{words.what}</span>
          {marks}
        </span>
      ) : null}
      {when ? (
        <time dateTime={when.dateTime} className="col-start-2 row-start-3 flex items-center gap-2 pr-4 whitespace-nowrap t-body-compact tabular-nums text-fg-2 @3xl:col-start-4 @3xl:row-start-1 @3xl:justify-end">
          {when.word ? <DueWord view={when.word} /> : null}{when.text}
        </time>
      ) : null}
      {showAssignee ? (
        <span title={`Исполнитель: ${task.assigneeDisplayName}`} className="col-start-2 row-start-4 max-w-40 truncate pr-4 t-body-compact text-fg-2 @3xl:col-start-5 @3xl:row-start-1">{shortPersonName(task.assigneeDisplayName)}</span>
      ) : words.from ? (
        <span title={`Кто поставил: ${words.from}`} className="col-start-2 row-start-4 max-w-48 truncate pr-4 t-body-compact text-fg-2 @3xl:col-start-5 @3xl:row-start-1">{words.sign === "agent" ? words.from : `От: ${shortPersonName(words.from)}`}</span>
      ) : null}
      <span className="col-start-3 row-start-1 flex items-center justify-end gap-2 @3xl:col-start-6">
        {done ? <span className="pr-3 t-label text-ok">Завершено</span> : <TaskLineActions task={task} client={client} call={words.sign === "call"} person={words.who?.href ?? null} />}
      </span>
      {error ? <p role="alert" className="col-start-2 row-start-5 pb-2 t-body-compact text-danger @3xl:col-end-7 @3xl:row-start-2">{error}</p> : null}
    </li>
  );
}
