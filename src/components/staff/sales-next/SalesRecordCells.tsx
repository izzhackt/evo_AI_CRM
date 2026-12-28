import { StatusBadge, type DataTableColumn } from "@/components/kit";
import { SalesWithdrawalControl } from "@/components/staff/SalesWithdrawal";
import { Badge } from "@/components/ui/badge";
import { SALES_STATUS_MISSING_TEXT } from "@/lib/sales-register-view";

import { SalesCurrencyPill } from "./SalesCurrencyPill";
import type { SalesRowData } from "./sales-next-types";

type Column = DataTableColumn<SalesRowData>;
const byText = new Intl.Collator("ru", { sensitivity: "base" }).compare;
/** Заголовок в несколько строк, как в таблице отдела. */
const head = (label: string, width = "w-20") => <span className={`block whitespace-normal text-left ${width}`}>{label}</span>;

/** Текстовый столбец: одна строка, длинное — с многоточием и подсказкой; пустое — пустая ячейка. Сортируется только названное. */
function textColumn(id: string, header: string, value: (row: SalesRowData) => string, { width, sortable = false }: Readonly<{ width?: string; sortable?: boolean }> = {}): Column {
  return {
    id, header: () => head(header, width), accessorFn: value, enableSorting: sortable, sortFn: (a, b) => byText(value(a.original), value(b.original)), meta: { label: header, mobile: "hide" },
    cell: ({ row }) => <span className="block max-w-36 truncate t-meta" title={value(row.original) || undefined}>{value(row.original)}</span>,
  };
}
/** Столбец таблицы отдела, которого пока нет в записи продажи: пустой, ничего не выдумывается. */
function blankColumn(id: string, header: string, width?: string): Column {
  return {
    id, header: () => <span title="В CRM этого поля пока нет">{head(header, width)}</span>, accessorFn: () => "", enableSorting: false, meta: { label: header, mobile: "hide" },
    cell: () => <span className="sr-only">нет в CRM</span>,
  };
}
/** Сумма в своём столбце, валюта — в соседнем «таблеткой»; на телефоне (карточка) валюта рядом с суммой. */
function moneyColumn(id: "cost" | "paid", header: string, amount: (row: SalesRowData) => string | null, currency: (row: SalesRowData) => string | null, sortBy: (row: SalesRowData) => number): Column {
  return {
    id, header: () => head(header, "w-20"), accessorFn: sortBy, meta: { align: "end", label: header },
    cell: ({ row }) => <span className="block whitespace-nowrap t-meta tabular-nums" title={id === "paid" ? row.original.paidTitle ?? undefined : undefined}
      data-paid-contract={id === "paid" ? row.original.paidContract ?? undefined : undefined}>{amount(row.original)}<span className="md:hidden"> {currency(row.original)}</span></span>,
  };
}
const currencyColumn = (id: string, header: string, value: (row: SalesRowData) => string | null): Column => ({
  id, header: () => head(header, "w-16"), accessorFn: (row) => value(row) ?? "", enableSorting: false, meta: { label: header, mobile: "hide" },
  cell: ({ row }) => <SalesCurrencyPill currency={value(row.original)} />,
});

/**
 * Колонки «Отчёта продаж» — столбцы таблицы отдела по порядку (владелец 27.12.2026), плюс «Долг» (просил 06.11) и действие
 * «Убрать» / «Вернуть». Чего в записи продажи нет (родители, дата оплаты, чек, доп. оплаты), — пустая колонка.
 */
export function salesRecordColumns({ showRest, showAction }: Readonly<{ showRest: boolean; showAction: boolean }>): Column[] {
  const number: Column = {
    id: "number", header: "№", accessorFn: (row) => row.number, enableSorting: false, meta: { mobile: "hide" },
    cell: ({ row }) => <span className="block w-6 text-right t-meta tabular-nums text-fg-3">{row.original.number}</span>,
  };
  const name: Column = {
    id: "name", header: "ФИО", accessorFn: (row) => row.name, enableHiding: false, meta: { mobile: "title", label: "Студент" },
    cell: ({ row }) => {
      const one = row.original;
      return (
        <span className="grid w-60 gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate t-body-compact" title={one.name}>{one.name}</span>
            {one.refusal ? <span className="shrink-0" title={one.refusal.word} data-row-withdrawal={one.refusal.tone}><StatusBadge label="Отказ" tone={one.refusal.tone} /></span> : null}
            {one.reviewTone === "review" ? <span className="shrink-0" title={`Уточнить: ${one.reviewText}`} data-row-review="">
              <StatusBadge label="Уточнить" /><span className="sr-only">: {one.reviewText}</span></span> : null}
          </span>
          <span className="block truncate t-meta text-fg-3 md:hidden">{[one.country, one.dateFull].filter(Boolean).join(" · ")}</span>
        </span>
      );
    },
  };
  const date: Column = {
    id: "date", header: () => head("Дата подписания договора"), accessorFn: (row) => row.signingDate ?? "", sortUndefined: "last", meta: { mobile: "hide", label: "Дата подписания договора" },
    cell: ({ row }) => {
      const one = row.original;
      return (
        <span className="block whitespace-nowrap t-meta tabular-nums">
          {one.signingDate && one.dateFull ? <time dateTime={one.signingDate}>{one.dateFull}</time> : null}
          {one.reportMonth ? <time dateTime={one.reportMonth.dateTime} className="block text-fg-3" data-report-month={one.reportMonth.dateTime} title={`Месяц отчёта: ${one.reportMonth.words}`}><span className="sr-only">месяц отчёта </span>{one.reportMonth.compact}</time> : null}
        </span>
      );
    },
  };
  // Статуса нет и запись помечена из-за этого — так и сказано тихо, как раньше.
  const status: Column = {
    id: "status", header: () => head("Статус"), accessorFn: (row) => row.status, enableSorting: false, meta: { label: "Статус", mobile: "hide" },
    cell: ({ row }) => {
      const one = row.original;
      const missing = !one.status && one.reviewText === SALES_STATUS_MISSING_TEXT;
      return <span className={`block max-w-36 truncate t-meta ${missing ? "text-fg-3" : ""}`} title={one.status || undefined}>{missing ? one.reviewText : one.status}</span>;
    },
  };
  const manager: Column = {
    id: "manager", header: "Менеджер", accessorFn: (row) => row.manager, sortFn: (a, b) => byText(a.original.manager, b.original.manager), meta: { label: "Менеджер", mobile: "hide" },
    cell: ({ row }) => row.original.manager ? <Badge variant="secondary" className="max-w-36">{row.original.manager}</Badge> : null,
  };
  const debt: Column = {
    id: "rest", header: "Долг", accessorFn: (row) => row.debtMinor ?? -1, meta: { align: "end", label: "Долг" },
    cell: ({ row }) => {
      const one = row.original;
      const owed = one.debtMinor !== null && one.debtMinor > 0;
      return (
        <span className={`block whitespace-nowrap t-meta tabular-nums ${owed ? "text-danger" : "text-fg-2"}`} title={one.remainderTitle ?? undefined} data-no-remainder={one.noRemainder ?? undefined} data-debt={owed ? "" : undefined}>
          {owed ? <span className="sr-only">Долг: </span> : null}{one.remainder ?? "—"}{one.noRemainder ? <span className="sr-only"> ({one.remainderTitle})</span> : null}
        </span>
      );
    },
  };
  const action: Column = {
    id: "action", header: "Действие", enableSorting: false, enableHiding: false, accessorFn: () => "", meta: { mobile: "hide" },
    // В плотной сетке кнопка 32 px (десктоп; порог доступности — 24 px) и уходит в поля ячейки: строка остаётся низкой.
    cell: ({ row }) => row.original.action
      ? <span className="-my-1.5 block [&>*>button]:min-h-8" data-sale-action=""><SalesWithdrawalControl record={{ id: row.original.id, version: row.original.action.version }} name={row.original.name} withdrawn={row.original.action.withdrawn} requestId={row.original.action.requestId} /></span>
      : null,
  };
  return [
    number, name,
    textColumn("phone", "Номер телефона аппликанта", (row) => row.phone, { width: "w-24" }), textColumn("country", "Страна", (row) => row.country, { sortable: true }),
    blankColumn("parentName", "ФИО родителей", "w-16"), blankColumn("parentPhone", "Номер телефона родителей", "w-16"),
    moneyColumn("cost", "Сумма договора", (row) => row.costAmount, (row) => row.costCurrency, (row) => row.costMinor ?? -1),
    currencyColumn("costCurrency", "Валюта договора", (row) => row.costCurrency), date,
    moneyColumn("paid", "Сумма оплаты", (row) => row.paidAmount, (row) => row.paidCurrency, (row) => row.paidMinor ?? -1),
    currencyColumn("paidCurrency", "Валюта оплаты", (row) => row.paidCurrency),
    blankColumn("paidDate", "Дата оплаты", "w-16"), blankColumn("receipt", "Чек", "w-10"),
    textColumn("university", "Университет", (row) => row.university, { sortable: true }), textColumn("program", "Программа", (row) => row.program, { sortable: true }),
    textColumn("direction", "Направление", (row) => row.direction), textColumn("intake", "Интейк", (row) => row.intake),
    status, manager,
    blankColumn("extraPayment", "Доп оплаты (чек прикрепите)", "w-24"), blankColumn("extraDate", "Дата (доп оплаты)", "w-20"),
    ...(showRest ? [debt] : []),
    ...(showAction ? [action] : []),
  ];
}
