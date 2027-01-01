/**
 * Сводка «Отчёта продаж» как в таблице отдела (владелец 27.12.2026): «План продаж» и строки менеджеров (план, факт, остаток, сумма
 * поступлений в сомах) и блок валют. Считается из тех же строк выборки, что таблица (по дате продажи, без архива). «Факт» — как продажи:
 * отказы (307) не считаются; поступления — все оплаты записей и доплаты (499), включая отказные: деньги получены (так считает и таблица отдела).
 * Пересчёт только по курсу EVO; нет курса валюты — суммы в сомах нет, а не ноль.
 */
import type { SalesRegisterRow, SalesRegisterTarget } from "./platform-sales-register-contract.ts";
import { salesConvertMinor, type SalesEvoRates } from "./sales-evo-rate.ts";
import { salesRowReceived } from "./sales-register-view.ts";

/** Порядок строк блока валют как в таблице отдела. */
export const SALES_EXCEL_CURRENCIES = ["USD", "KGS", "RUB", "EUR"] as const;

export type SalesPlanLine = Readonly<{ name: string; plan: number | null; fact: number; rest: number | null; receivedKgsMinor: number | null }>;
export type SalesCurrencyLine = Readonly<{ currency: string; minor: number; kgsMinor: number | null }>;
export type SalesExcelSummary = Readonly<{
  total: SalesPlanLine;
  managers: readonly SalesPlanLine[];
  currencies: readonly SalesCurrencyLine[];
  /** null — часть оплат не переводится в сомы: нет курса. */
  totalKgsMinor: number | null;
  missingRates: readonly string[];
  /** Записи в силе, у которых оплата не указана: в поступления не вошли. */
  paidUnknown: number;
}>;

/** Тот же ключ, что `platform_private.sales_manager_label_key` (253): пробелы, точки в конце и регистр. */
export const salesManagerKey = (label: string): string => label.trim().replace(/\s+/gu, " ").replace(/[.\s]+$/u, "").toLowerCase();

type Sum = { name: string; fact: number; kgs: number; incomplete: boolean };
const empty = (name: string): Sum => ({ name, fact: 0, kgs: 0, incomplete: false });

export function salesExcelSummary(args: Readonly<{
  rows: readonly SalesRegisterRow[];
  rates: SalesEvoRates;
  /** Планы выборки (`workspace.targets`): у плана менеджера есть `managerLabel`, у плана отдела нет. */
  targets: readonly Pick<SalesRegisterTarget, "reportMonth" | "managerLabel" | "targetCount">[];
  /** Месяц плана «2026-12-01»; null — весь год или выборка сужена фильтрами: с планом не сравниваем. */
  planMonth: string | null;
  managerName: (row: SalesRegisterRow) => string;
}>): SalesExcelSummary {
  const total = empty("План продаж");
  const people = new Map<string, Sum>();
  const paid = new Map<string, number>();
  const missing = new Set<string>();
  let paidUnknown = 0;
  for (const row of args.rows) {
    if (row.archived) continue;
    const name = args.managerName(row);
    const key = row.managerKey || salesManagerKey(name);
    const person = people.get(key) ?? empty(name || "Менеджер не указан");
    people.set(key, person);
    if (!row.withdrawal) { person.fact += 1; total.fact += 1; }
    const received = salesRowReceived(row);
    if (!received.length && !row.withdrawal) paidUnknown += 1;
    for (const payment of received) {
      paid.set(payment.currency, (paid.get(payment.currency) ?? 0) + payment.minor);
      const kgs = salesConvertMinor(payment.minor, payment.currency, "KGS", args.rates);
      if (kgs === null) {
        missing.add(payment.currency);
        person.incomplete = total.incomplete = true;
        continue;
      }
      person.kgs += kgs;
      total.kgs += kgs;
    }
  }

  const month = args.planMonth ? args.targets.filter((target) => target.reportMonth === args.planMonth) : [];
  const plans = new Map<string, number>();
  for (const target of month) {
    const label = target.managerLabel?.trim().replace(/\s+/gu, " ");
    if (!label) continue;
    const key = salesManagerKey(label);
    plans.set(key, target.targetCount);
    if (!people.has(key)) people.set(key, empty(label));
  }
  const line = (sum: Sum, plan: number | null): SalesPlanLine => ({
    name: sum.name, plan, fact: sum.fact, rest: plan === null ? null : plan - sum.fact, receivedKgsMinor: sum.incomplete ? null : sum.kgs,
  });

  return {
    total: line(total, month.find((target) => !target.managerLabel?.trim())?.targetCount ?? null),
    managers: [...people.entries()].map(([key, sum]) => line(sum, plans.get(key) ?? null))
      .sort((a, b) => b.fact - a.fact || a.name.localeCompare(b.name, "ru")),
    currencies: SALES_EXCEL_CURRENCIES.map((currency) => {
      const minor = paid.get(currency) ?? 0;
      return { currency, minor, kgsMinor: minor === 0 ? 0 : salesConvertMinor(minor, currency, "KGS", args.rates) };
    }),
    totalKgsMinor: total.incomplete ? null : total.kgs,
    missingRates: [...missing].sort(),
    paidUnknown,
  };
}
