import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { SalesExcelSummary, SalesPlanLine } from "@/lib/sales-excel-summary";

import { SalesCurrencyPill } from "./SalesCurrencyPill";
import type { SalesSheetSummaryData } from "./sales-next-types";

const money = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rateFormat = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const amount = (minor: number | null) => (minor === null ? "—" : money.format(minor / 100));
const count = (value: number | null) => (value === null ? "—" : value.toLocaleString("ru-RU"));
/** Панель с сеткой: на «Отчётах» мягкой карточкой, как и таблица записей ниже. */
const PANEL = "v3-cellgrid min-w-0 overflow-auto rounded-card border border-border bg-surface";
/** Узкое окно листает панель вбок: область с именем получает фокус, чтобы листать с клавиатуры. */
const region = (label: string) => ({ role: "region", "aria-label": label, tabIndex: 0 }) as const;
const NUMBER = "text-right tabular-nums";
const HEAD = "text-right";

/** «План продаж» и по каждому менеджеру: план, факт, остаток и сумма поступлений в сомах. */
export function SalesPlanTable({ summary }: Readonly<{ summary: SalesExcelSummary }>) {
  const line = (one: SalesPlanLine, total: boolean) => {
    const size = total ? "t-item" : "t-meta";
    return (
      <TableRow key={one.name} data-summary-row={total ? "total" : "manager"}>
        <TableCell className={size}>{one.name}</TableCell>
        <TableCell className={`${size} ${NUMBER}`}>{count(one.plan)}</TableCell>
        <TableCell className={`${size} ${NUMBER}`}>{count(one.fact)}</TableCell>
        <TableCell className={`${size} ${NUMBER}`}>{count(one.rest)}</TableCell>
        <TableCell className={`${size} ${NUMBER}`} title={one.receivedKgsMinor === null ? "Нет курса EVO" : undefined}>{amount(one.receivedKgsMinor)}</TableCell>
      </TableRow>
    );
  };
  return (
    <div className={PANEL} data-testid="sales-plan-table" {...region("План и факт по менеджерам")}>
      <Table aria-label="План и факт по менеджерам">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Менеджер</TableHead><TableHead className={HEAD}>План</TableHead><TableHead className={HEAD}>Факт</TableHead>
            <TableHead className={HEAD}>Остаток</TableHead><TableHead className={HEAD}>Сумма поступлений, KGS</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>{line(summary.total, true)}{summary.managers.map((one) => line(one, false))}</TableBody>
      </Table>
    </div>
  );
}

/** Поступления по валютам: сумма в валюте и она же в сомах по курсу EVO, «Всего» в сомах. */
export function SalesCurrencyTable({ summary }: Readonly<{ summary: SalesExcelSummary }>) {
  return (
    <div className={PANEL} data-testid="sales-currency-table" {...region("Поступления по валютам")}>
      <Table aria-label="Поступления по валютам">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Валюта</TableHead><TableHead className={HEAD}>Сумма в валюте</TableHead><TableHead className={HEAD}>Сумма в KGS</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {summary.currencies.map((line) => (
            <TableRow key={line.currency}>
              <TableCell><SalesCurrencyPill currency={line.currency} /></TableCell>
              <TableCell className={`t-meta ${NUMBER}`}>{amount(line.minor)}</TableCell>
              <TableCell className={`t-meta ${NUMBER}`}>{amount(line.kgsMinor)}</TableCell>
            </TableRow>
          ))}
          <TableRow data-summary-row="total">
            <TableCell className="t-item" colSpan={2}>Всего</TableCell>
            <TableCell className={`t-item ${NUMBER}`} title={summary.totalKgsMinor === null ? "Нет курса EVO" : undefined}>{amount(summary.totalKgsMinor)}</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>
  );
}

/** Строка курсов: курс EVO на день последней правки; RUB, KZT и CNY в CRM не задаются. */
export function SalesRatesTable({ rates }: Readonly<{ rates: SalesSheetSummaryData["rates"] }>) {
  const value = (kgs: number | null) => (kgs === null ? "—" : rateFormat.format(kgs));
  return (
    <div className={`${PANEL} w-fit max-w-full`} data-testid="sales-rates-table" {...region("Курс EVO в сомах")}>
      <Table aria-label="Курс EVO в сомах">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Дата курса</TableHead>
            {["USD", "EUR", "RUB", "KZT", "CNY"].map((currency) => <TableHead key={currency} className={HEAD}>{currency}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell className="t-meta tabular-nums">{rates.date ?? "—"}</TableCell>
            {[rates.usd, rates.eur, null, null, null].map((kgs, index) => <TableCell key={index} className={`t-meta ${NUMBER}`}>{value(kgs)}</TableCell>)}
          </TableRow>
        </TableBody>
      </Table>
    </div>
  );
}
