"use client";

import Link from "next/link";

import { DataTable, EmptyState, HelpTip, WidgetCard, type DataTableColumn } from "@/components/kit";
import { shortPersonName } from "@/components/staff/queue/person-name";
import { StageChip } from "@/components/staff/blocks/StatusChip";
import { Button } from "@/components/ui/button";
import type { DepartmentAdmissionsRow, DepartmentReportsRead } from "@/lib/department-reports-contract";
import { admissionsPhaseCounts } from "@/lib/v3/department-reports-view";

const NO_NAME = "Без имени";
const number = new Intl.NumberFormat("ru-RU");
const person = (name: string | null) => (
  <span className="block max-w-56 truncate" title={name ?? undefined}>{name ? shortPersonName(name) : NO_NAME}</span>
);
const num = (value: number) => <span className="block tabular-nums">{number.format(value)}</span>;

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

const ADMISSIONS_HELP = "Куратор дела — как указано в деле, а не ответственный из amoCRM. Считаются дела в работе. Фаза — по шагу дела на доске его направления. Просрочено — открытые задачи куратора со сроком раньше сегодняшнего дня. На проверке — присланные документы его дел, которые ещё никто не принял.";

/** Итог по всем кураторам: дела в работе, просроченные задачи, документы на проверке — мягкими карточками, как «Главное». */
function Totals({ rows }: Readonly<{ rows: readonly DepartmentAdmissionsRow[] }>) {
  const sum = (pick: (row: DepartmentAdmissionsRow) => number) => rows.reduce((total, row) => total + pick(row), 0);
  const overdue = sum((row) => row.tasksOverdue);
  const cells = [
    { label: "Дела в работе", value: sum((row) => row.casesOpen), danger: false },
    { label: "Просрочено задач", value: overdue, danger: overdue > 0 },
    { label: "Документов на проверке", value: sum((row) => row.documentsWaiting), danger: false },
  ];
  return (
    <ul className="grid grid-cols-1 gap-4 @3xl:grid-cols-3 @3xl:gap-5" aria-label="Поступление: итого" data-testid="admissions-totals">
      {cells.map((cell, index) => (
        <li key={cell.label} className="v3-soft-card min-w-0 p-5 @3xl:p-6">
          <p className="flex min-h-6 items-center gap-1.5 t-label text-fg-2">
            {cell.label}
            {index === 0 ? <HelpTip label="Пояснение: как считается отчёт поступления">{ADMISSIONS_HELP}</HelpTip> : null}
          </p>
          <p className={`v3-soft-figure mt-2 tabular-nums ${cell.danger ? "text-danger" : ""}`}>{number.format(cell.value)}</p>
        </li>
      ))}
    </ul>
  );
}

/**
 * «Отчёт поступления» (16.12.2026; прежде вкладка «Отделы»): кураторы — дела в работе по фазам, просроченные задачи и документы
 * на проверке. Числа читает база (`department_reports_v1`, только настоящий администратор); страница только складывает итог и
 * переводит шаг дела в фазу доски. Нет строк — честное пустое состояние.
 */
export function DepartmentsNext({ read }: Readonly<{ read: DepartmentReportsRead }>) {
  if (read.status === "denied") {
    return <div className="rounded-card border border-border bg-surface" data-testid="v3-departments-denied"><EmptyState title="Нет доступа к отчёту поступления: он открыт администратору." /></div>;
  }
  if (read.status === "unavailable") {
    return (
      <div role="alert" className="rounded-card border border-border bg-card" data-testid="v3-departments-unavailable">
        <EmptyState tone="danger" title="Не удалось загрузить отчёт поступления. Проверьте подключение и повторите." action={<Button variant="outline" asChild><Link href="/finance?tab=admissions">Обновить</Link></Button>} />
      </div>
    );
  }
  const { admissions } = read.reports;
  return (
    <div className="grid min-w-0 gap-4" data-testid="v3-departments">
      <Totals rows={admissions} />
      <WidgetCard title="По кураторам">
        {admissions.length === 0
          ? <EmptyState title="Ни за одним куратором нет дел в работе." />
          : <DataTable label="Поступление по кураторам" data={admissions} columns={ADMISSIONS_COLUMNS} getRowId={(row) => row.membershipId} searchable={false} paginate={false} columnMenu={false} />}
      </WidgetCard>
    </div>
  );
}
