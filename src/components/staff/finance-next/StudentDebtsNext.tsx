"use client";

import Link from "next/link";

import { DataTable, EmptyState, HelpTip, type DataTableColumn } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { salesRateText } from "@/lib/sales-evo-rate";
import { SALES_REPORT_HREF } from "@/lib/sales-register-navigation";
import type { StudentDebtRow, StudentDebtsRead } from "@/lib/student-debts-contract";
import { caseCountry, caseProgram } from "@/lib/v3/wording";

const number = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
/** «120 000 KGS» как записано: сумма в минимальных единицах и её валюта, без пересчёта. */
const amount = (minor: number, currency: string) => `${number.format(minor / 100)} ${currency}`;
/** Строка дела ведёт в дело, строка продажи без дела — в её запись «Отчёта продаж». */
const rowHref = (row: StudentDebtRow) => row.caseId
  ? `/profile?case=${encodeURIComponent(row.caseId)}`
  : `${SALES_REPORT_HREF}&record=${encodeURIComponent(row.saleId ?? "")}`;
const nameOf = (row: StudentDebtRow) => row.studentName ?? "Имя не указано";
/** «Китай · Computer Science»: страна дела словом (в базе код `CN` или `China`), программа как записана; код направления не рисуется. */
const placeOf = (row: StudentDebtRow) => [caseCountry(row.country), caseProgram(row.direction)].filter(Boolean).join(" · ");

function buildColumns(): DataTableColumn<StudentDebtRow>[] {
  const money = (id: string, header: string, value: (row: StudentDebtRow) => number, strong = false): DataTableColumn<StudentDebtRow> => ({
    id, header, accessorFn: value, meta: { align: "end", label: header },
    cell: ({ row }) => <span className={`block truncate tabular-nums ${strong ? "font-medium text-danger" : ""}`}>{amount(value(row.original), row.original.currency)}</span>,
  });
  return [
    {
      id: "student", header: "Студент", accessorFn: nameOf, meta: { mobile: "title", opensRow: true }, enableHiding: false,
      cell: ({ row }) => (
        <span className="grid min-w-0 max-w-56 gap-0.5">
          <Link href={rowHref(row.original)} className="block truncate underline-offset-4 hover:underline" title={nameOf(row.original)}>{nameOf(row.original)}</Link>
          {row.original.kind === "sale" ? <span className="block truncate t-meta text-fg-2" data-debt-sale-only="">продажа, дела нет</span> : null}
          {row.original.hasUnconvertedPayments ? <span className="block truncate t-meta text-fg-2" data-debt-other-currency="" title="Оплата в другой валюте, а курса EVO для неё нет: в долг она не вычтена">есть оплата без курса EVO</span> : null}
        </span>
      ),
    },
    money("debt", "Долг", (row) => row.debtMinor, true),
    money("cost", "Стоимость договора", (row) => row.costMinor),
    money("paid", "Оплачено", (row) => row.paidMinor),
    {
      id: "direction", header: "Страна · направление", accessorFn: placeOf, meta: { label: "Страна · направление", mobile: "hide" },
      cell: ({ row }) => <span className="block max-w-56 truncate text-fg-2">{placeOf(row.original) || "—"}</span>,
    },
    {
      id: "curator", header: "Куратор", accessorFn: (row) => row.curator ?? "", meta: { label: "Куратор", mobile: "hide" },
      cell: ({ row }) => <span className="block max-w-48 truncate text-fg-2">{row.original.kind === "sale" ? "—" : row.original.curator ?? "Не назначен"}</span>,
    },
  ];
}

const COLUMNS = buildColumns();

/** Как считается долг, простыми словами (владелец 11.12.2026: брать оплаты и из дела, и из «Отчёта продаж»). */
export const DEBT_RULE = "Долг = стоимость договора минус оплачено. Учитываются и дела, и «Отчёт продаж»: один студент — одна строка. Если оплата записана и в деле, и в продаже, берётся большая из двух записей: это одни и те же деньги, они не складываются. Оплата в другой валюте (например, в сомах по договору в долларах) пересчитывается по курсу EVO из «Отчёта продаж»; без курса она не вычитается, и строка про это говорит. Продажа, у которой дела нет, — своя строка; отказ и архив не входят. Итоги — отдельно по каждой валюте.";

/**
 * «Долги студентов»: студенты, у которых стоимость договора больше оплаченного, по убыванию долга — из дел и «Отчёта продаж»
 * вместе (436). Оплата в другой валюте пересчитана базой по «Курсу EVO»; итоги — по каждой валюте отдельно, валюты не складываются.
 * Строка ведёт в дело, а продажа без дела — в «Отчёт продаж». Цифры читает функция базы `student_debts_v2`
 * (право «Финансы» на всю организацию), страница ничего не считает сама. Нет долгов — честное пустое состояние, а не нули.
 */
export function StudentDebtsNext({ read }: Readonly<{ read: StudentDebtsRead }>) {
  if (read.status === "denied") {
    return <div className="rounded-card border border-border bg-surface" data-testid="v3-student-debts-denied"><EmptyState title="Нет доступа к долгам студентов: нужно право «Полный просмотр финансов» на всю организацию." /></div>;
  }
  if (read.status === "unavailable") {
    return (
      <div role="alert" className="rounded-card border border-border bg-card" data-testid="v3-student-debts-unavailable">
        <EmptyState tone="danger" title="Не удалось загрузить долги студентов. Проверьте подключение и повторите." action={<Button variant="outline" asChild><Link href="/finance?tab=debts">Обновить</Link></Button>} />
      </div>
    );
  }
  const { rows, totals, truncated, rowCount } = read.debts;
  const rateText = read.rates ? salesRateText(read.rates, true) : null;
  return (
    <div className="grid min-w-0 gap-4" data-testid="v3-student-debts">
      {rows.length === 0 ? (
        <div className="rounded-card border border-border bg-card"><EmptyState title="Долгов нет." description="По всем делам и продажам оплачено не меньше стоимости договора." /></div>
      ) : (
        <>
          {/* Итоги — мягкими карточками, как «Главное» (15.12.2026): по одной на валюту, валюты не складываются. */}
          <ul className="grid grid-cols-1 gap-4 @3xl:grid-cols-2 @3xl:gap-5 @6xl:grid-cols-3" data-testid="student-debts-totals" aria-label="Итого долг по валютам">
            {totals.map((total, index) => (
              <li key={total.currency} className="v3-soft-card min-w-0 p-5 @3xl:p-6">
                <p className="flex min-h-6 items-center gap-1.5 t-label text-fg-2">
                  Итого долг · {total.currency}
                  {index === 0 ? <HelpTip label="Пояснение: как считается долг">{DEBT_RULE}</HelpTip> : null}
                </p>
                <p className="v3-soft-figure is-money mt-2 tabular-nums">{amount(total.debtMinor, total.currency)}</p>
                <p className="mt-3 t-body-compact tabular-nums text-fg-2">студентов {total.rowCount.toLocaleString("ru-RU")} · договоры {amount(total.costMinor, total.currency)} · оплачено {amount(total.paidMinor, total.currency)}</p>
              </li>
            ))}
          </ul>
          <p className="t-meta text-fg-2" data-testid="student-debts-rule">{DEBT_RULE}</p>
          {rateText ? <p className="t-meta text-fg-3" data-testid="student-debts-rate">{rateText}</p> : null}
          <DataTable label={`Долги студентов: ${rowCount}`} data={rows} columns={COLUMNS} getRowId={(row) => `${row.kind}:${row.caseId ?? row.saleId}:${row.currency}`}
            searchPlaceholder="Поиск по студенту" paginate={false} columnMenu={false} empty={<EmptyState title="Ничего не найдено." />} />
          {truncated ? <p className="t-meta text-fg-2" role="status">Показаны {rows.length.toLocaleString("ru-RU")} студентов с самым большим долгом из {rowCount.toLocaleString("ru-RU")}; итоги выше — по всем.</p> : null}
        </>
      )}
    </div>
  );
}
