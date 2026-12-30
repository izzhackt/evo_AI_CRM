"use client";

import { DataTable, EmptyState, HelpTip, type DataTableColumn } from "@/components/kit";
import type { DirectionRow, Money } from "@/lib/v3/finance-dashboard";

import { amount } from "./StudentDebtsNext";

/** Суммы одной ячейки: каждая валюта своей строкой; пусто — тире, не прочитано — словами. */
function Cell({ lines, tone }: Readonly<{ lines: readonly Money[] | null; tone?: "danger" }>) {
  if (lines === null) return <span className="text-fg-3">нет данных</span>;
  if (lines.length === 0) return <span className="text-fg-3">—</span>;
  return (
    <span className={`grid gap-0.5 whitespace-nowrap tabular-nums ${tone === "danger" ? "text-danger" : ""}`}>
      {lines.map((line) => <span key={line.currency}>{amount(line.minor, line.currency)}</span>)}
    </span>
  );
}

function columns(month: string): DataTableColumn<DirectionRow>[] {
  const money = (id: "received" | "expected" | "overdue" | "debt", header: string, tone?: "danger"): DataTableColumn<DirectionRow> => ({
    id, header, accessorFn: (row) => row[id]?.length ?? 0, meta: { align: "end", label: header }, enableSorting: false,
    cell: ({ row }) => <Cell lines={row.original[id]} tone={tone} />,
  });
  return [
    { id: "direction", header: "Направление", accessorFn: (row) => row.label, meta: { mobile: "title" }, enableHiding: false, enableSorting: false,
      cell: ({ row }) => <span className="font-medium">{row.original.label}</span> },
    money("received", `Получено за ${month}`),
    money("expected", "Ждём по графику"),
    money("overdue", "Просрочено", "danger"),
    money("debt", "Долг"),
  ];
}

export function FinanceDirections({ rows, month, partial }: Readonly<{ rows: readonly DirectionRow[]; month: string; partial: boolean }>) {
  return (
    <section className="grid min-w-0 gap-3" aria-labelledby="finance-directions-title" data-testid="finance-directions">
      <h2 id="finance-directions-title" className="flex items-center gap-1.5 t-section">По направлениям
        <HelpTip label="Пояснение: по направлениям">Страна дела, а у продажи без дела — страна из «Отчёта продаж». Италия, Чехия, Польша, Австрия и Германия — «Европа». «Ждём по графику» — тот же срок, что в карточке сверху.</HelpTip>
      </h2>
      <DataTable label="Деньги по направлениям" data={rows} columns={columns(month)} getRowId={(row) => row.key} searchPlaceholder={null} paginate={false}
        columnMenu={false} empty={<EmptyState title={partial ? "Часть сумм не загрузилась: по направлениям пока нечего показать." : "Пока нет ни платежей, ни долгов по направлениям."} />} />
    </section>
  );
}
