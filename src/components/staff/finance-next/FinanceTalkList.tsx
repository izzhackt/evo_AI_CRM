"use client";

import Link from "next/link";
import { useState } from "react";

import { DataTable, EmptyState, HelpTip, type DataTableColumn } from "@/components/kit";
import { shortPersonName } from "@/components/staff/queue/person-name";
import { Button } from "@/components/ui/button";
import type { FinanceDashboard, TalkRow } from "@/lib/v3/finance-dashboard";

import { amount } from "./StudentDebtsNext";

/** Сколько строк на экране без «Все»: остальные раскрываются тут же. */
const ON_SCREEN = 8;
const date = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}`;
const due = (row: TalkRow) => row.days < 0 ? `просрочено ${-row.days} дн.` : row.days === 0 ? "сегодня" : row.days === 1 ? "завтра" : `через ${row.days} дн.`;
const href = (row: TalkRow) => `/profile?case=${encodeURIComponent(row.caseId)}&tab=money`;

const Name = ({ row }: Readonly<{ row: TalkRow }>) => <Link href={href(row)} className="block truncate underline-offset-4 hover:underline" title={row.student}>{row.student}</Link>;
const Due = ({ row }: Readonly<{ row: TalkRow }>) => <span className={`whitespace-nowrap tabular-nums ${row.days < 0 ? "text-danger" : ""}`}>{date(row.dueOn)} · {due(row)}</span>;
const curatorName = (row: TalkRow) => row.curator ? shortPersonName(row.curator) : "Без куратора";

/** Свёрнутый список: старые долги не прячут сегодняшние — ближайшим достаётся не меньше половины строк, свободные места отдаются другим. */
function collapsed(rows: readonly TalkRow[]): TalkRow[] {
  const late = rows.filter((row) => row.days < 0);
  const soon = rows.filter((row) => row.days >= 0);
  const soonShown = Math.min(soon.length, Math.max(ON_SCREEN - late.length, ON_SCREEN / 2));
  return [...late.slice(0, ON_SCREEN - soonShown), ...soon.slice(0, soonShown)];
}

const columns: DataTableColumn<TalkRow>[] = [
  { id: "student", header: "Студент", accessorFn: (row) => row.student, meta: { mobile: "title", opensRow: true }, enableHiding: false, enableSorting: false,
    cell: ({ row }) => <span className="block max-w-72"><Name row={row.original} /></span> },
  { id: "amount", header: "Сумма", accessorFn: (row) => row.amount.minor, meta: { align: "end", label: "Сумма" }, enableSorting: false,
    cell: ({ row }) => <span className="whitespace-nowrap font-medium tabular-nums">{amount(row.original.amount.minor, row.original.amount.currency)}</span> },
  { id: "due", header: "Срок", accessorFn: (row) => row.dueOn, meta: { label: "Срок" }, enableSorting: false, cell: ({ row }) => <Due row={row.original} /> },
  { id: "curator", header: "Куратор", accessorFn: (row) => row.curator ?? "", meta: { label: "Куратор", mobile: "hide" }, enableSorting: false,
    cell: ({ row }) => <span className="block max-w-48 truncate text-fg-2" title={row.original.curator ?? undefined}>{curatorName(row.original)}</span> },
];

/** Пусто — значит, на этой неделе платежей нет; платежи без срока сюда не попадают, и это сказано. */
function emptyText(talk: Extract<FinanceDashboard["talk"], { status: "ready" }>): string {
  return [
    `Просроченных платежей нет, в ближайшие ${talk.soonDays} дней сроков тоже нет.`,
    talk.nextDueOn ? `Ближайший срок — ${date(talk.nextDueOn)}.` : null,
    talk.undated.length ? `Без срока ${talk.undated.map((line) => amount(line.minor, line.currency)).join(" · ")}: такие платежи сюда не попадают, поставьте срок в деле.` : null,
  ].filter(Boolean).join(" ");
}

/** «С кем говорить сегодня»: просроченные и платежи ближайших дней, самые ранние сверху. Имя ведёт в «Деньги» дела. */
export function FinanceTalkList({ talk }: Readonly<{ talk: FinanceDashboard["talk"] }>) {
  const [all, setAll] = useState(false);
  return (
    <section className="grid min-w-0 gap-3" aria-labelledby="finance-talk-title" data-testid="finance-talk">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h2 id="finance-talk-title" className="flex items-center gap-1.5 t-section">С кем говорить сегодня
          <HelpTip label="Пояснение: с кем говорить сегодня">Студенты с просроченным платежом и с платежом в ближайшие 7 дней по графику активных дел. Сумма — сколько осталось оплатить.</HelpTip>
        </h2>
        {talk.status === "ready" && talk.rows.length > ON_SCREEN ? (
          <Button variant="outline" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Свернуть" : `Все ${talk.total}`}</Button>
        ) : null}
      </div>
      {talk.status === "failed" ? (
        <p role="alert" className="rounded-card border border-border bg-card p-4 t-body-compact text-danger">Не удалось загрузить график платежей. Обновите страницу.</p>
      ) : (
        <>
          <DataTable label={`С кем говорить сегодня: ${talk.total}`} data={all ? talk.rows : collapsed(talk.rows)} columns={columns} getRowId={(row) => row.id}
            searchPlaceholder={null} paginate={false} columnMenu={false} empty={<EmptyState title="Нет платежей на этой неделе" description={emptyText(talk)} />} />
          {all && talk.total > talk.rows.length ? <p className="t-meta text-fg-2">Показаны {talk.rows.length} из {talk.total}.</p> : null}
        </>
      )}
    </section>
  );
}
