"use client";

import type { MouseEvent } from "react";

import { IntentPrefetchLink } from "@/components/IntentPrefetchLink";
import { INTERACTIVE, focusRecordOpener } from "@/components/kit/DataTableParts";
import { TableCell, TableRow } from "@/components/ui/table";
import { todayDialLeadId } from "@/lib/v3/telephony-dial";
import type { TodayBand } from "@/lib/v3/today-queue";
import { todayRowWords, type TodayLine as Line, type TodayTaskLead } from "@/lib/v3/today-view";
import { cn } from "@/lib/utils";

import { DueWord } from "../blocks/DueWord";
import { taskRowAbilities } from "../tasks/TaskQueueRow";
import { useTaskTable } from "../tasks/next/TaskTableContext";
import { TodayLineActions } from "./TodayLineActions";

const CELL = "h-11 px-3 py-0";
/** Срок уступает место кнопкам: под мышкой, при фокусе внутри строки и пока открыто меню «⋯». Читалке он слышен и тогда, дата — в подсказке клетки. */
const YIELDS = "pointer-fine:group-hover:sr-only pointer-fine:group-focus-within:sr-only pointer-fine:group-has-[[aria-expanded=true]]:sr-only";

/** Нажатие по свободному месту строки — то же, что по имени. Кнопки, меню и поле результата строку не открывают. */
function openRow(event: MouseEvent<HTMLTableRowElement>) {
  const target = event.target as HTMLElement;
  if (!event.currentTarget.contains(target) || target.closest(`${INTERACTIVE},[popover]`)) return;
  focusRecordOpener(event.currentTarget);
  event.currentTarget.querySelector<HTMLElement>("[data-queue-open]")?.click();
}

/**
 * Строка «Сегодня»: кто · что сделать · чья или на каком этапе · срок — всё в одну линию. Имя — ссылка на запись; действия появляются
 * на месте срока под мышкой и с клавиатуры, в покое значков в строке нет.
 */
export function TodayLine({ line, lead, group, note, extra }: Readonly<{
  line: Line;
  /** Клиент задачи-перезвона; null — его нет или он не прочитан. */
  lead: TodayTaskLead | null;
  group: TodayBand | null;
  /** Есть ли колонка «Что сделать»: у одних рабочих задач её нет. */
  note: boolean;
  /** Третья колонка: чья строка (открыто несколько людей) или этап клиента (открыт один). */
  extra: "owner" | "stage" | null;
}>) {
  const { nowIso, recent, errors, permissions, dial } = useTaskTable();
  const { item, key } = line;
  const now = new Date(nowIso);
  const words = todayRowWords(item, now, { lead, group });
  const done = Boolean(recent[key]);
  const can = item.task ? taskRowAbilities(item.task, permissions, true, now) : null;
  const dialLeadId = dial?.status === "ready" ? lead?.leadId ?? todayDialLeadId(item) : null;
  const actions = !done && Boolean(dialLeadId || can?.complete || can?.postpone || can?.transfer);
  return (
    <TableRow data-queue-row={key} data-today-source={item.source} onClick={openRow}
      className="group v3-queue-row cursor-pointer has-[[data-queue-open]:focus-visible]:bg-surface-2">
      <TableCell className={cn(CELL, "t-item")}>
        {/* Название рабочей задачи длиннее имени, а «Что сделать» рядом пусто: оно занимает обе колонки. */}
        <IntentPrefetchLink href={item.openHref} data-queue-open="" title={words.name}
          className={cn("-mb-px flex min-h-11 items-center", note && !words.note && "@3xl:w-[200%]")}>
          <span className={cn("min-w-0 truncate", done ? "text-fg-3 line-through" : "text-fg")}>{words.name}</span>
        </IntentPrefetchLink>
        {errors[key] ? <p role="alert" className="pb-2 t-meta whitespace-normal text-danger">{errors[key]}</p> : null}
      </TableCell>
      {note ? <TableCell title={words.note ?? undefined} className={cn(CELL, "hidden truncate text-fg-2 @3xl:table-cell")}>{words.note}</TableCell> : null}
      {extra === null ? null : (
        <TableCell title={(extra === "owner" ? line.owner : words.stage) ?? undefined} className={cn(CELL, "hidden pe-0 text-fg-2 @3xl:table-cell")}>
          {item.assignHref ? (
            <IntentPrefetchLink href={item.assignHref} data-today-assign="" aria-label={`Назначить ответственного: ${words.name}`} className="inline-flex min-h-11 items-center text-fg underline underline-offset-4 hover:text-fg-2">Назначить</IntentPrefetchLink>
          ) : <span className="-me-2 block truncate">{extra === "owner" ? line.owner : words.stage}</span>}
        </TableCell>
      )}
      <TableCell title={words.word?.title ?? undefined} className={cn(CELL, "relative")}>
        {done ? <span className="t-caption text-ok">Завершено</span> : words.word ? (
          <time dateTime={words.word.dateTime ?? undefined} className={actions ? YIELDS : undefined}><DueWord view={words.word} /></time>
        ) : null}
        {actions ? (
          <div className="v3-card-menu absolute inset-y-0 start-0 hidden items-center pointer-fine:flex">
            <TodayLineActions task={item.task} lead={lead} dialLeadId={dialLeadId} name={words.name} complete={Boolean(can?.complete)} />
          </div>
        ) : null}
      </TableCell>
    </TableRow>
  );
}
