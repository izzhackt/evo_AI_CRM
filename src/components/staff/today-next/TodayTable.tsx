"use client";

import { useState } from "react";

import { IntentPrefetchLink } from "@/components/IntentPrefetchLink";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TODAY_WINDOW, type TodayBand } from "@/lib/v3/today-queue";
import { todayNote, type TodayLine as Line, type TodayTaskLead } from "@/lib/v3/today-view";

import { QUEUE_QUIET_LINK } from "../queue/QueueStates";
import { focusQueueRow } from "../queue/useQueueKeyboard";
import { TodayLine } from "./TodayLine";

const STEP = 20;
const EXTRA = { owner: "Сотрудник", stage: "Этап" } as const;

/** Ширина колонок в клетках ряда чисел: колонка начинается ровно под своим числом. */
function columnCells(cells: number, note: boolean, extra: boolean): readonly number[] {
  const tail = extra ? [1, 1] : [1];
  const room = cells - tail.length;
  const name = cells > 5 ? 2 : 1;
  return note ? [name, Math.max(1, room - name), ...tail] : [room, ...tail];
}

/**
 * Один список вместо карточек по группам: первые строки и «Показать ещё». Колонки стоят под числами (`TodayNumbers`), поэтому ширины
 * берутся от числа клеток.
 */
export function TodayTable({ label, subject, lines, leads, group, extra, cells, total, rest }: Readonly<{
  /** Имя таблицы для читалки. */
  label: string;
  /** О ком строки: «Клиент», «Студент», «Задача». */
  subject: string;
  lines: readonly Line[];
  leads: Readonly<Record<string, TodayTaskLead>> | null;
  group: TodayBand | null;
  extra: "owner" | "stage" | null;
  /** Сколько клеток в ряду чисел. */
  cells: number;
  /** Сколько строк всего; null — прочитано не целиком. */
  total: number | null;
  /** Где лежат строки, которых на странице нет; null — такого списка нет. */
  rest: string | null;
}>) {
  const [size, setSize] = useState(TODAY_WINDOW);
  // У одних рабочих задач «Что сделать» пусто в каждой строке: колонки нет, название занимает её место.
  const note = lines.some(({ key, item }) => todayNote(item, leads?.[key] ?? null));
  const widths = columnCells(cells, note, extra !== null);
  const sum = widths.reduce((all, width) => all + width, 0);
  const hidden = Math.max(total ?? 0, lines.length) - Math.min(size, lines.length);
  const more = lines.length > size;
  function showMore() {
    const next = lines[size].key;
    setSize(size + STEP);
    // Клавиатура продолжает с первой открывшейся строки, а не с начала страницы.
    requestAnimationFrame(() => focusQueueRow(next));
  }
  return (
    <section className="v3-soft-card min-w-0 overflow-hidden px-2" data-today-table="" data-queue-list="">
      <Table aria-label={label} className="table-fixed">
        <colgroup>
          {widths.map((width, index) => (
            <col key={index} className={index === 0 || index === widths.length - 1 ? undefined : "hidden @3xl:table-column"} style={{ width: `${(width / sum) * 100}%` }} />
          ))}
        </colgroup>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="px-3">{subject}</TableHead>
            {note ? <TableHead className="hidden px-3 @3xl:table-cell">Что сделать</TableHead> : null}
            {extra ? <TableHead className="hidden px-3 @3xl:table-cell">{EXTRA[extra]}</TableHead> : null}
            <TableHead className="px-3">Срок</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {lines.slice(0, size).map((line) => <TodayLine key={line.key} line={line} lead={leads?.[line.key] ?? null} group={group} note={note} extra={extra} />)}
        </TableBody>
      </Table>
      {hidden > 0 ? (
        <div className="flex h-11 items-center border-t border-border px-3 tabular-nums">
          {more ? <button type="button" data-today-more="" onClick={showMore} className={QUEUE_QUIET_LINK}>{`Показать ещё ${hidden}`}</button>
            : rest ? <IntentPrefetchLink href={rest} className={QUEUE_QUIET_LINK}>{`Остальные ${hidden}`}</IntentPrefetchLink>
              : <span className="t-meta text-fg-3">{`Показаны первые ${lines.length} из ${total}`}</span>}
        </div>
      ) : null}
    </section>
  );
}
