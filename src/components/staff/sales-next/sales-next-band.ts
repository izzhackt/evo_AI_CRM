import type { SalesRegisterRow, SalesRegisterWorkspace } from "@/lib/platform-sales-register-contract";
import type { SalesCountRead } from "@/lib/sales-numbers-contract";
import { SALES_RATE_CURRENCIES, type SalesEvoRates } from "@/lib/sales-evo-rate";
import { recordsWord } from "@/lib/sales-register-view";
import { salesManagerTotals, type SalesAmount, type SalesReportTotals } from "@/lib/sales-report-totals";

import { salesMoney } from "./sales-next-rows";
import type { SalesBandData, SalesBandNote, SalesManagersData } from "./sales-next-types";

const records = (count: number) => `${count.toLocaleString("ru-RU")} ${recordsWord(count)}`;
const sales = (count: number) => `${count.toLocaleString("ru-RU")} ${count % 10 === 1 && count % 100 !== 11 ? "продаже" : "продажам"}`;
const amounts = (list: readonly SalesAmount[]) => list.map((item) => salesMoney(item.minor, item.currency) ?? "");
const rateNumber = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 4 });

/** «1 USD = 87,5 KGS · EUR — не задан»; ни одного курса и ни одной оплаты в другой валюте — ничего. */
export function salesRateText(rates: SalesEvoRates | null, needed: boolean): string | null {
  if (rates === null) return needed ? "Курс EVO не прочитан: долг по оплате в другой валюте не посчитан." : null;
  const parts = SALES_RATE_CURRENCIES.map((code) => (rates[code] ? `1 ${code} = ${rateNumber.format(rates[code]!)} KGS` : `${code} — не задан`));
  return needed || SALES_RATE_CURRENCIES.some((code) => rates[code]) ? `Курс EVO: ${parts.join(" · ")}` : null;
}

/**
 * Сводка «Отчёта продаж» (11.12.2026): «Продажи» против плана, стоимость, оплачено и долг — из тех же строк, что таблица и «Продажи по
 * менеджерам» (`totals`, по дате продажи). Строки не прочитаны целиком — число из `staff_sales_count_v1` (то же правило), денег нет.
 * Что не вошло и почему долг не посчитан — предупреждениями на виду, со ссылкой, где это поправить.
 */
export function salesBandData(args: Readonly<{
  totals: SalesReportTotals | null;
  count: SalesCountRead | null;
  workspace: SalesRegisterWorkspace;
  rates: SalesEvoRates | null;
  target: number | null;
  /** План месяца прочитан (месяц выбран, чтение удалось): только тогда можно сказать «план не задан». */
  planRead: boolean;
  filtered: boolean;
  undatedHref: string;
  rateEditable: boolean;
}>): SalesBandData {
  const { totals, count, workspace, rates, target, filtered } = args;
  const available = count?.status === "available" ? count.count : null;
  const salesNumber = totals?.sales ?? (filtered ? null : available?.sales ?? null);
  const notes: SalesBandNote[] = [];
  if (available && available.undated > 0) {
    notes.push({ text: `Без даты продажи — ${records(available.undated)}: в отчёт месяца не входят.`, link: { href: args.undatedHref, label: "Показать" } });
  }
  if (workspace.withdrawn.count > 0) {
    const paid = workspace.withdrawn.paid.map((line) => salesMoney(line.paidMinor, line.currency)).join(" и ");
    notes.push({ text: `Отказ — ${records(workspace.withdrawn.count)}${paid ? `, по ним оплачено ${paid}` : ""}: в продажи и суммы не входят.`, link: null });
  }
  if (totals) {
    const { noCost, paidUnknown, noRate } = totals.noDebt;
    const why = [
      noRate > 0 ? `нет курса ${totals.missingRates.join(" и ") || "EVO"} — ${noRate.toLocaleString("ru-RU")}` : null,
      noCost > 0 ? `нет стоимости — ${noCost.toLocaleString("ru-RU")}` : null,
      paidUnknown > 0 ? `оплата не указана — ${paidUnknown.toLocaleString("ru-RU")}` : null,
    ].filter(Boolean);
    if (why.length > 0) {
      notes.push({ text: `Долг не посчитан по ${sales(noCost + paidUnknown + noRate)}: ${why.join(", ")}.${noRate > 0 && args.rateEditable ? " Задайте курс кнопкой «Курс EVO»." : ""}`, link: null });
    }
  }
  return {
    sales: salesNumber,
    salesError: salesNumber === null && count?.status === "unavailable" ? "Не удалось посчитать продажи." : null,
    basis: `по дате продажи${filtered ? ", с фильтрами" : ""}`,
    plan: filtered ? null : target !== null
      ? `план ${target.toLocaleString("ru-RU")}${salesNumber === null ? "" : salesNumber >= target ? " · план выполнен" : ` · осталось ${(target - salesNumber).toLocaleString("ru-RU")}`}`
      : args.planRead ? "план не задан" : null,
    money: totals ? { cost: amounts(totals.cost), paid: amounts(totals.paid), debt: amounts(totals.debt) } : null,
    notes,
    rateText: salesRateText(rates, (totals?.byRate ?? 0) > 0 || (totals?.noDebt.noRate ?? 0) > 0),
  };
}

/** «Продажи по менеджерам»: число, стоимость и долг по тем же правилам, что у сводки; внизу итог. */
export function salesManagersData(rows: readonly SalesRegisterRow[], totals: SalesReportTotals, rates: SalesEvoRates,
  managerName: (row: SalesRegisterRow) => string): SalesManagersData {
  const line = (name: string, value: SalesReportTotals) => ({ name, count: value.sales, cost: amounts(value.cost), debt: amounts(value.debt) });
  return {
    managers: salesManagerTotals(rows, rates, managerName).map((group) => line(group.name, group.totals)),
    total: line("Итого", totals),
  };
}
