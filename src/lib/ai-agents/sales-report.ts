/**
 * «Отчёт продаж» для агента «Директор» (513): база отдаёт строки тем же отбором, что страница, без личных данных, а суммы,
 * долг по курсу EVO и отказы считает та же функция, что и страницу (`salesReportTotals`). Разрез по менеджеру равен странице
 * с выбранным менеджером: тот же ключ и то же имя, что в меню отчёта. Второго правила денег нет. Ответ не разобрался — `null`:
 * сырые строки агенту не отдаются.
 */
import { parseSalesRegisterRow, type SalesRegisterRow } from "../platform-sales-register-contract.ts";
import { parseSalesEvoRates, parseSalesEvoRatesUpdatedAt, type SalesEvoRates } from "../sales-evo-rate.ts";
import { salesExcelSummary, type SalesExcelSummary, type SalesPlanLine } from "../sales-excel-summary.ts";
import { salesReportTotals, type SalesAmount, type SalesReportTotals } from "../sales-report-totals.ts";
import { caseCountry } from "../v3/wording.ts";

export const AGENT_SALES_REPORT_NOTE =
  "Как «Отчёт продаж» на экране: по дате продажи (записи без даты отдельно), архив не входит, отказы не в продажах. "
  + "summary_table — таблица экрана: план, факт, остаток (план минус факт) и сумма поступлений в сомах по менеджерам и по "
  + "валютам (все оплаты записей и доплаты, по отказам тоже; в сомы по курсу EVO). cost, paid, debt — стоимость договоров, "
  + "оплата по ним и остаток в валюте договора (оплата в другой валюте входит по сумме менеджера или по курсу EVO); валюты "
  + "не складываются. received — «Получено за месяц», как на «Отчётах»: оплаты по делам и из отчёта продаж по дате платежа, "
  + "без пересчёта. Курс EVO — сколько сомов за единицу валюты, его задают в CRM; нет курса — нет суммы в сомах и долга в "
  + "этой валюте. План — число продаж на месяц, заданное в CRM (отдел и менеджеры); без него план и остаток пустые. "
  + "С signed_from и signed_to — только договоры с датой продажи в этих числах: плана тогда нет, а received остаётся за "
  + "целые месяцы.";

const GROUP_BY = ["month", "country", "manager", "direction"] as const;
type GroupBy = (typeof GROUP_BY)[number];
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/u;

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
/** Имя менеджера как на странице: имя из меню отчёта, иначе написание записи без лишних пробелов. */
const tidy = (value: string): string => value.trim().replace(/\s+/gu, " ");

const money = (amounts: readonly SalesAmount[]): Record<string, string> =>
  Object.fromEntries(amounts.map((amount) => [amount.currency, (amount.minor / 100).toFixed(2)]));

const refusedCount = (rows: readonly SalesRegisterRow[]): number => rows.filter((row) => !row.archived && row.withdrawal).length;

function totalsView(totals: SalesReportTotals) {
  return {
    sales: totals.sales,
    cost: money(totals.cost),
    paid: money(totals.paid),
    debt: money(totals.debt),
    // Продажи без долга в числах: нет стоимости, оплата не указана или не разобрана, нет курса.
    debt_unknown: { no_cost: totals.noDebt.noCost, paid_unknown: totals.noDebt.paidUnknown, no_rate: totals.noDebt.noRate },
  };
}

type Received = Readonly<{ month: string; currency: string; amount: string; students: number }>;
type Target = Readonly<{ month: string; managerLabel: string | null; target: number }>;

function parseTargets(value: unknown): Target[] | null {
  if (!Array.isArray(value)) return null;
  const items: Target[] = [];
  for (const entry of value) {
    const item = record(entry);
    if (!item || typeof item.month !== "string" || !MONTH.test(item.month)
      || (item.manager_label !== null && typeof item.manager_label !== "string") || typeof item.target !== "number") return null;
    items.push({ month: item.month, managerLabel: item.manager_label, target: item.target });
  }
  return items;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const optionalDay = (value: unknown): value is string | null | undefined =>
  value === null || value === undefined || (typeof value === "string" && DAY.test(value));

const amount = (minor: number | null): string | null => (minor === null ? null : (minor / 100).toFixed(2));
const planLine = (line: SalesPlanLine) =>
  ({ manager: line.name, plan: line.plan, fact: line.fact, rest: line.rest, received_kgs: amount(line.receivedKgsMinor) });

/** Таблица «Отчёта продаж» целиком: те же строки и те же правила, что у экрана (`salesExcelSummary`). */
function summaryTable(summary: SalesExcelSummary) {
  const total = planLine(summary.total);
  return {
    total: { plan: total.plan, fact: total.fact, rest: total.rest, received_kgs: total.received_kgs },
    managers: summary.managers.map(planLine),
    received_by_currency: summary.currencies.filter((line) => line.minor !== 0)
      .map((line) => ({ currency: line.currency, amount: amount(line.minor), kgs: amount(line.kgsMinor) })),
    received_total_kgs: amount(summary.totalKgsMinor),
    paid_unknown: summary.paidUnknown,
  };
}

/** «Получено за месяц» считает база тем же расчётом, что экран; здесь только проверка формы. */
function parseReceived(value: unknown): Received[] | null {
  if (!Array.isArray(value)) return null;
  const items: Received[] = [];
  for (const entry of value) {
    const item = record(entry);
    if (!item || typeof item.month !== "string" || !MONTH.test(item.month) || typeof item.currency !== "string"
      || !/^[A-Z]{3}$/u.test(item.currency) || typeof item.amount !== "string" || !/^\d+\.\d{2}$/u.test(item.amount)
      || typeof item.students !== "number") return null;
    items.push({ month: item.month, currency: item.currency, amount: item.amount, students: item.students });
  }
  return items;
}

function monthsBetween(from: string, to: string): string[] {
  const months: string[] = [];
  let [year, month] = from.split("-").map(Number) as [number, number];
  for (let step = 0; step < 48; step += 1) {
    const current = `${year}-${String(month).padStart(2, "0")}`;
    if (current > to) break;
    months.push(current);
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
  return months;
}

function groupView(
  rows: readonly SalesRegisterRow[],
  rates: SalesEvoRates,
  groupBy: GroupBy,
  managerName: (row: SalesRegisterRow) => string,
) {
  const keyOf = {
    month: (row: SalesRegisterRow) => row.signingDate?.slice(0, 7) ?? "без даты",
    // «China» и «Китай» — одна страна.
    country: (row: SalesRegisterRow) => caseCountry(row.country) ?? (tidy(row.country) || "Страна не указана"),
    manager: (row: SalesRegisterRow) => row.managerKey ?? "",
    direction: (row: SalesRegisterRow) => tidy(row.direction) || "Направление не указано",
  }[groupBy];
  const groups = new Map<string, SalesRegisterRow[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  const views = [...groups].map(([key, members]) => ({
    label: groupBy === "manager" ? managerName(members[0]!) || "Менеджер не указан" : key,
    ...totalsView(salesReportTotals(members, rates)),
    refused: refusedCount(members),
  }));
  return groupBy === "month"
    ? views.sort((a, b) => a.label.localeCompare(b.label))
    : views.sort((a, b) => b.sales - a.sales || a.label.localeCompare(b.label, "ru"));
}

export function buildAgentSalesReport(data: unknown): Readonly<Record<string, unknown>> | null {
  const input = record(data);
  if (!input) return null;
  const { from_month: from, to_month: to, rows: rawRows, undated, managers: rawManagers, targets: rawTargets } = input;
  const groupBy = GROUP_BY.find((value) => value === input.group_by);
  if (typeof from !== "string" || !MONTH.test(from) || typeof to !== "string" || !MONTH.test(to) || !groupBy
    || !Array.isArray(rawRows) || typeof undated !== "number" || !record(rawManagers) || !Array.isArray(rawTargets)
    || !optionalDay(input.signed_from) || !optionalDay(input.signed_to)) return null;
  // Отбор по дням внутри месяцев: с месячным планом такие числа не сравнивают.
  const signed = input.signed_from || input.signed_to
    ? { from: input.signed_from ?? null, to: input.signed_to ?? null }
    : null;
  const rates = parseSalesEvoRates(input.rates);
  const received = parseReceived(input.received);
  const targets = parseTargets(rawTargets);
  if (rates === null || received === null || targets === null) return null;
  let rows: SalesRegisterRow[];
  try {
    rows = rawRows.map(parseSalesRegisterRow);
  } catch {
    return null;
  }
  const names = record(rawManagers)!;
  const managerName = (row: SalesRegisterRow): string => {
    const known = row.managerKey ? names[row.managerKey] : undefined;
    return typeof known === "string" && known ? known : tidy(row.managerLabel);
  };
  const totals = salesReportTotals(rows, rates);
  // Одним месяцем экран сравнивает факт с планом; год или несколько месяцев — без плана.
  const screen = salesExcelSummary({
    rows,
    rates,
    targets: targets.map((target) => ({ reportMonth: `${target.month}-01`, managerLabel: target.managerLabel,
      targetCount: target.target })),
    planMonth: from === to && !signed ? `${from}-01` : null,
    managerName,
  });
  const teamPlan = new Map(targets.filter((target) => target.managerLabel === null).map((target) => [target.month, target.target]));
  return {
    note: AGENT_SALES_REPORT_NOTE,
    from_month: from,
    to_month: to,
    group_by: groupBy,
    ...(signed ? { signed_period: signed } : {}),
    ...totalsView(totals),
    refused: refusedCount(rows),
    received,
    undated_records: undated,
    paid_converted_by_evo_rate: totals.byRate,
    missing_rates: totals.missingRates,
    summary_table: summaryTable(screen),
    evo_rates: rates,
    evo_rates_updated_at: parseSalesEvoRatesUpdatedAt(input.rates),
    plan: signed ? null : monthsBetween(from, to).map((month) => ({
      month,
      sales: rows.filter((row) => !row.archived && !row.withdrawal && row.signingDate?.slice(0, 7) === month).length,
      plan: teamPlan.get(month) ?? null,
    })),
    groups: groupView(rows, rates, groupBy, managerName),
  };
}
