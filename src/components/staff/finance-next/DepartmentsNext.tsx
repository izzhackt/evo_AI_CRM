"use client";

import Link from "next/link";

import { DataTable, EmptyState, WidgetCard, type DataTableColumn } from "@/components/kit";
import { shortPersonName } from "@/components/staff/queue/person-name";
import { StageChip } from "@/components/staff/blocks/StatusChip";
import { Button } from "@/components/ui/button";
import type { DepartmentAdmissionsRow, DepartmentReportsRead } from "@/lib/department-reports-contract";
import { admissionsPhaseCounts, type SalesDepartmentRow, type SalesDepartmentView } from "@/lib/v3/department-reports-view";

const NO_NAME = "Без имени";
const number = new Intl.NumberFormat("ru-RU");
const person = (name: string | null) => (
  <span className="block max-w-56 truncate" title={name ?? undefined}>{name ? shortPersonName(name) : NO_NAME}</span>
);
const num = (value: number) => <span className="block tabular-nums">{number.format(value)}</span>;

const dash = <span className="block text-fg-3" title="Подпись менеджера не сопоставлена с сотрудником">—</span>;

function salesColumns({ calls, salesShown }: SalesDepartmentView): DataTableColumn<SalesDepartmentRow>[] {
  const columns: DataTableColumn<SalesDepartmentRow>[] = [
    { id: "name", header: "Менеджер", accessorFn: (row) => row.name ?? NO_NAME, meta: { mobile: "title" }, enableHiding: false, cell: ({ row }) => person(row.original.name) },
  ];
  if (salesShown) {
    columns.push({ id: "sales", header: "Продаж за месяц", accessorFn: (row) => row.sales ?? -1, meta: { align: "end", label: "Продаж за месяц" }, cell: ({ row }) => row.original.sales === null ? dash : num(row.original.sales) });
  }
  columns.push({ id: "open", header: "Лидов в работе", accessorFn: (row) => row.leadsOpen ?? -1, meta: { align: "end", label: "Лидов в работе" }, cell: ({ row }) => row.original.leadsOpen === null ? dash : num(row.original.leadsOpen) });
  if (calls === "off") return columns;
  columns.push({
    id: "calls", header: "Звонков за месяц", accessorFn: (row) => row.calls?.total ?? -1, meta: { align: "end", label: "Звонков за месяц" },
    cell: ({ row }) => row.original.calls
      ? <span className="block tabular-nums" title="Всего звонков, из них отвеченных">{number.format(row.original.calls.total)} <span className="text-fg-3">(отвечено {number.format(row.original.calls.answered)})</span></span>
      : dash,
  });
  return columns;
}

const ADMISSIONS_COLUMNS: DataTableColumn<DepartmentAdmissionsRow>[] = [
  { id: "name", header: "Куратор", accessorFn: (row) => row.name ?? NO_NAME, meta: { mobile: "title" }, enableHiding: false, cell: ({ row }) => person(row.original.name) },
  {
    id: "cases", header: "Дела в работе", accessorFn: (row) => row.casesOpen, meta: { label: "Дела в работе" },
    cell: ({ row }) => (
      <span className="grid gap-1">
        {num(row.original.casesOpen)}
        <span className="flex flex-wrap gap-1">
          {admissionsPhaseCounts(row.original.stages).map((one) => <StageChip key={one.phase} label={`${one.title}: ${one.count}`} phase={one.phase} />)}
        </span>
      </span>
    ),
  },
  {
    id: "overdue", header: "Просрочено задач", accessorFn: (row) => row.tasksOverdue, meta: { align: "end", label: "Просрочено задач" },
    cell: ({ row }) => <span className={`block tabular-nums ${row.original.tasksOverdue > 0 ? "font-medium text-danger" : ""}`}>{number.format(row.original.tasksOverdue)}</span>,
  },
  { id: "docs", header: "Документов на проверке", accessorFn: (row) => row.documentsWaiting, meta: { align: "end", label: "Документов на проверке" }, cell: ({ row }) => num(row.original.documentsWaiting) },
];

const SALES_HELP = "Менеджеры и число продаж за месяц — из «Отчёта продаж» (без архивных и убранных из продаж). Лиды в работе и звонки есть только у тех, чью подпись сопоставили с сотрудником («Менеджеры в отчёте»): у остальных прочерк. Лиды — открытые сейчас, закреплённые за сотрудником; звонки — из отчёта по звонкам за месяц.";
const ADMISSIONS_HELP = "Куратор дела — как указано в деле, а не ответственный из amoCRM. Считаются дела в работе. Фаза — по шагу дела на доске его направления. Просрочено — открытые задачи куратора со сроком раньше сегодняшнего дня. На проверке — присланные документы его дел, которые ещё никто не принял.";

/**
 * «Отделы»: два отчёта по сотрудникам — «Продажи» и «Поступление». Числа читает база (`department_reports_v1`, только настоящий
 * администратор); страница ничего не считает сама, кроме перевода шага дела в фазу доски. Нет строк — честное пустое состояние.
 */
export function DepartmentsNext({ read, sales, periodText }: Readonly<{ read: DepartmentReportsRead; sales: SalesDepartmentView | null; periodText: string }>) {
  if (read.status === "denied") {
    return <div className="rounded-card border border-border bg-surface" data-testid="v3-departments-denied"><EmptyState title="Нет доступа к отчёту «Отделы»: он открыт администратору." /></div>;
  }
  if (read.status === "unavailable" || !sales) {
    return (
      <div role="alert" className="rounded-card border border-border bg-card" data-testid="v3-departments-unavailable">
        <EmptyState tone="danger" title="Не удалось загрузить отчёт «Отделы». Проверьте подключение и повторите." action={<Button variant="outline" asChild><Link href="/finance?tab=departments">Обновить</Link></Button>} />
      </div>
    );
  }
  const { admissions, leadsOpenTotal, leadsOpenOwned } = read.reports;
  return (
    <div className="grid min-w-0 gap-4" data-testid="v3-departments">
      <WidgetCard title="Продажи" help={SALES_HELP} actions={<Button variant="outline" size="sm" asChild><Link href="/finance?tab=sales">Отчёт продаж</Link></Button>}>
        <p className="mb-3 t-meta text-fg-2" data-testid="departments-period">Период: {periodText}</p>
        {sales.rows.length === 0
          ? <EmptyState title="Нет продаж в этом месяце, нет лидов и звонков у сотрудников." />
          : <DataTable label="Продажи по сотрудникам" data={sales.rows} columns={salesColumns(sales)} getRowId={(row) => row.id} searchable={false} paginate={false} columnMenu={false} />}
        {leadsOpenOwned * 2 < leadsOpenTotal
          ? <p className="mt-3 t-meta text-fg-2" data-testid="departments-leads-owned">За сотрудниками закреплено {number.format(leadsOpenOwned)} из {number.format(leadsOpenTotal)} открытых лидов.</p> : null}
        {!sales.salesShown ? <p className="mt-3 t-meta text-fg-2" role="status">Продажи месяца не загрузились, остальные числа выше посчитаны.</p> : null}
        {sales.calls === "unavailable" ? <p className="mt-3 t-meta text-fg-2" role="status">Звонки не загрузились, остальные числа выше посчитаны.</p> : null}
      </WidgetCard>
      <WidgetCard title="Поступление" help={ADMISSIONS_HELP}>
        <p className="mb-3 t-meta text-fg-2">Дела в работе и задачи — на сегодня, без периода.</p>
        {admissions.length === 0
          ? <EmptyState title="Ни за одним куратором нет дел в работе." />
          : <DataTable label="Поступление по кураторам" data={admissions} columns={ADMISSIONS_COLUMNS} getRowId={(row) => row.membershipId} searchable={false} paginate={false} columnMenu={false} />}
      </WidgetCard>
    </div>
  );
}
