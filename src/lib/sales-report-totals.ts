/**
 * Итоги «Отчёта продаж» (владелец 11.12.2026: одно правило и долг по курсу EVO). Все числа страницы — сводка, «Продажи по
 * менеджерам» — считаются здесь из одних и тех же строк выборки (по дате продажи, 427), поэтому сверху и в итоге таблицы одно число.
 * В продажи не входят архив и отказ (307). Деньги — по валюте договора: оплата в другой валюте входит суммой менеджера («Оплачено в
 * валюте договора») или по курсу EVO; нельзя посчитать — запись названа числом, а не нулём. Валюты между собой не складываются.
 */
import type { SalesRegisterRow } from "./platform-sales-register-contract.ts";
import type { SalesEvoRates } from "./sales-evo-rate.ts";
import { salesRowNoRemainder, salesRowPaidTotal, salesRowReceived, salesRowRemainder } from "./sales-register-view.ts";

export type SalesAmount = Readonly<{ currency: string; minor: number }>;
export type SalesReportTotals = Readonly<{
  sales: number;
  cost: readonly SalesAmount[];
  paid: readonly SalesAmount[];
  /** Сумма положительных остатков; переплата долгом не считается и долг других не уменьшает. */
  debt: readonly SalesAmount[];
  /** Оплата пересчитана по курсу EVO (суммы менеджера нет). */
  byRate: number;
  /** Почему у части продаж долга нет: нет стоимости, оплата не указана или не разобрана, нет курса валюты. */
  noDebt: Readonly<{ noCost: number; paidUnknown: number; noRate: number }>;
  /** Валюты, курса которых не хватило. */
  missingRates: readonly string[];
}>;

const add = (map: Map<string, number>, currency: string, minor: number) => map.set(currency, (map.get(currency) ?? 0) + minor);
const list = (map: Map<string, number>): SalesAmount[] =>
  [...map.entries()].map(([currency, minor]) => ({ currency, minor })).sort((a, b) => a.currency.localeCompare(b.currency));

export function salesReportTotals(rows: readonly SalesRegisterRow[], rates: SalesEvoRates): SalesReportTotals {
  const cost = new Map<string, number>(), paid = new Map<string, number>(), debt = new Map<string, number>();
  const noDebt = { noCost: 0, paidUnknown: 0, noRate: 0 };
  const missing = new Set<string>();
  let sales = 0, byRate = 0;
  for (const row of rows) {
    const why = salesRowNoRemainder(row, rates);
    if (why === "archived" || why === "withdrawn") continue;
    sales += 1;
    if (why === "no_cost") { noDebt.noCost += 1; continue; }
    const currency = row.serviceCostCurrency!;
    add(cost, currency, row.serviceCostMinor!);
    if (why === "paid_unclear" || why === "paid_missing") { noDebt.paidUnknown += 1; continue; }
    if (why === "other_currency") {
      noDebt.noRate += 1;
      for (const code of [currency, ...salesRowReceived(row).map((payment) => payment.currency)]) if (code !== "KGS" && !(code in rates)) missing.add(code);
      continue;
    }
    const total = salesRowPaidTotal(row, rates)!;
    if (total.byRate) byRate += 1;
    add(paid, currency, total.minor);
    const rest = salesRowRemainder(row, rates)!;
    if (rest > 0) add(debt, currency, rest);
  }
  return { sales, cost: list(cost), paid: list(paid), debt: list(debt), byRate, noDebt, missingRates: [...missing].sort() };
}

/** Продажи по менеджерам — те же правила, что у итогов: число, стоимость и долг по валютам; больше продаж — выше. */
export type SalesManagerTotals = Readonly<{ name: string; totals: SalesReportTotals }>;
export function salesManagerTotals(
  rows: readonly SalesRegisterRow[],
  rates: SalesEvoRates,
  managerName: (row: SalesRegisterRow) => string,
): readonly SalesManagerTotals[] {
  const groups = new Map<string, { name: string; rows: SalesRegisterRow[] }>();
  for (const row of rows) {
    if (row.archived || row.withdrawal) continue;
    const name = managerName(row) || "Менеджер не указан";
    const key = row.managerKey || name.toLocaleLowerCase("ru");
    const group = groups.get(key) ?? { name, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((group) => ({ name: group.name, totals: salesReportTotals(group.rows, rates) }))
    .sort((a, b) => b.totals.sales - a.totals.sales || a.name.localeCompare(b.name, "ru"));
}
