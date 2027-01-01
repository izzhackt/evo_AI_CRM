"use client";

import { MoreHorizontalIcon } from "lucide-react";
import { useMemo, useRef } from "react";

import { DataTable, type DataTableColumn } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EXPENSE_SOURCE_NOTE, type ExpenseCategory, type ExpenseEntry } from "@/lib/finance-expenses-contract";
import { formatIsoDay, formatMinor } from "@/lib/marketing-view";
import { cn } from "@/lib/utils";

const money = (minor: number, currency: string) => formatMinor(String(minor), currency);
const period = (entry: ExpenseEntry) => entry.periodStart === entry.paidOn && entry.periodEnd === entry.paidOn
  ? null : `за ${formatIsoDay(entry.periodStart)} – ${formatIsoDay(entry.periodEnd)}`;

function amountNote(entry: ExpenseEntry): string | null {
  if (entry.shareMinor !== entry.amountMinor) return `в периоде ${money(entry.shareMinor, entry.currency)}`;
  if (entry.currency === "KGS") return null;
  return entry.amountKgsMinor === null ? "без курса EVO" : `${money(entry.amountKgsMinor, "KGS")} по курсу EVO`;
}

/** Действие строки; `from` — кнопка «⋯», куда вернётся фокус после окна. */
export type ExpenseRowAction = (entry: ExpenseEntry, from: HTMLElement | null) => void;
type Row = ExpenseEntry & Readonly<{ categoryLabel: string; onRepeat: ExpenseRowAction; onCancel: ExpenseRowAction }>;

function RowMenu({ entry }: Readonly<{ entry: Row }>) {
  const trigger = useRef<HTMLButtonElement>(null);
  // Окно открывается, когда меню уже закрылось: иначе они спорят за фокус (как в «Задачах»).
  const asked = useRef<ExpenseRowAction | null>(null);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button ref={trigger} variant="ghost" size="icon" aria-label={`Действия: ${entry.counterparty ?? formatIsoDay(entry.paidOn)}`}>
        <MoreHorizontalIcon aria-hidden="true" /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" onCloseAutoFocus={(event) => {
        const open = asked.current;
        if (!open) return;
        asked.current = null;
        event.preventDefault();
        open(entry, trigger.current);
      }}>
        <DropdownMenuItem onSelect={() => { asked.current = entry.onRepeat; }}>Повторить</DropdownMenuItem>
        {entry.cancelledAt ? null : <DropdownMenuItem onSelect={() => { asked.current = entry.onCancel; }}>Отменить</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Колонки объявлены один раз: ячейка — компонент, и новая функция на каждый рендер пересоздавала бы кнопку «⋯» (терялся фокус).
const COLUMNS: DataTableColumn<Row>[] = [
  {
    id: "paid", header: "Оплачено", accessorFn: (entry) => entry.paidOn,
    cell: ({ row }) => <span className="grid gap-0.5"><span className="tabular-nums">{formatIsoDay(row.original.paidOn)}</span>
      {period(row.original) ? <span className="t-meta text-fg-2">{period(row.original)}</span> : null}</span>,
  },
  {
    id: "category", header: "Категория", accessorFn: (entry) => entry.categoryLabel,
    cell: ({ row }) => <span className="block max-w-64">{row.original.categoryLabel}</span>,
  },
  {
    id: "what", header: "Кому и за что", accessorFn: (entry) => entry.counterparty ?? entry.description ?? "",
    meta: { mobile: "title" },
    cell: ({ row }) => {
      const entry = row.original;
      const note = [entry.description, entry.direction, entry.campaign, EXPENSE_SOURCE_NOTE[entry.source]].filter(Boolean).join(" · ");
      return <span className="grid min-w-0 max-w-96 gap-0.5">
        <span className={cn("truncate", entry.cancelledAt && "text-fg-3 line-through")} title={entry.counterparty ?? undefined}>{entry.counterparty ?? "—"}</span>
        {note ? <span className="truncate t-meta text-fg-2" title={note}>{note}</span> : null}
        {entry.cancelledAt ? <span className="truncate t-meta text-fg-2" title={entry.cancelReason ?? undefined}>
          Отменён{entry.cancelledByName ? `: ${entry.cancelledByName}` : ""}{entry.cancelReason ? ` — ${entry.cancelReason}` : ""}</span> : null}
      </span>;
    },
  },
  {
    id: "amount", header: "Сумма", accessorFn: (entry) => entry.amountMinor, meta: { align: "end" },
    cell: ({ row }) => <span className="grid justify-items-end gap-0.5">
      <span className={cn("tabular-nums", row.original.cancelledAt && "text-fg-3 line-through")}>{money(row.original.amountMinor, row.original.currency)}</span>
      {!row.original.cancelledAt && amountNote(row.original) ? <span className="t-meta text-fg-2 tabular-nums">{amountNote(row.original)}</span> : null}
    </span>,
  },
];
const WITH_ACTIONS: DataTableColumn<Row>[] = [...COLUMNS, {
  id: "actions", header: "", enableSorting: false, meta: { align: "end", label: "Действия" },
  cell: ({ row }) => <RowMenu entry={row.original} />,
}];

/** Записи журнала: дата, категория, кому и за что, сумма. Отменённая видна серой с причиной. */
export function ExpensesTable({ entries, categories, canManage, onRepeat, onCancel }: Readonly<{
  entries: readonly ExpenseEntry[]; categories: readonly ExpenseCategory[]; canManage: boolean;
  onRepeat: ExpenseRowAction; onCancel: ExpenseRowAction;
}>) {
  // Новые строки на каждый рендер таблица считает новыми данными и уходит на первую страницу (открыли окно — потеряли место).
  const rows = useMemo(() => {
    const labels = new Map(categories.map((category) => [category.id, category.label]));
    return entries.map((entry) => ({ ...entry, categoryLabel: labels.get(entry.categoryId) ?? "—", onRepeat, onCancel }));
  }, [entries, categories, onRepeat, onCancel]);
  return <DataTable label="Записи расходов" data={rows} columns={canManage ? WITH_ACTIONS : COLUMNS} getRowId={(row) => row.id}
    searchable={false} columnMenu={false} pageSize={25} keepPage />;
}
