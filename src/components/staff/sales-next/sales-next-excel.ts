import type { SalesRegisterRow, SalesRegisterWorkspace } from "@/lib/platform-sales-register-contract";
import type { SalesCountRead } from "@/lib/sales-numbers-contract";
import { salesExcelSummary } from "@/lib/sales-excel-summary";
import { SALES_RATE_CURRENCIES, type SalesEvoRates } from "@/lib/sales-evo-rate";
import { recordsWord } from "@/lib/sales-register-view";

import type { SalesNote, SalesSheetSummaryData } from "./sales-next-types";

const records = (count: number) => `${count.toLocaleString("ru-RU")} ${recordsWord(count)}`;
const short = new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit", timeZone: "Asia/Bishkek" });

/**
 * Сводка «Отчёта продаж» (27.12.2026, «как в таблице Excel»): план, факт и поступления по менеджерам и по валютам — из тех же строк, что
 * таблица записей (по дате продажи). Строки не прочитаны целиком — только число продаж по серверному счёту. Что не вошло и чего не
 * хватает — предупреждениями на виду, со ссылкой, где это поправить.
 */
export function salesSheetData(args: Readonly<{
  /** Все строки выборки; null — строк слишком много или прочитать не удалось; undefined — сводки нет вовсе (архив). */
  rows: readonly SalesRegisterRow[] | null | undefined;
  count: SalesCountRead | null;
  workspace: SalesRegisterWorkspace;
  rates: SalesEvoRates | null;
  ratesUpdatedAt: string | null;
  /** Месяц, с планом которого сравниваем; null — весь год или выборка сужена фильтрами. */
  planMonth: string | null;
  filtered: boolean;
  undatedHref: string;
  rateEditable: boolean;
  managerName: (row: SalesRegisterRow) => string;
}>): SalesSheetSummaryData {
  const { rows, count, workspace, rates, filtered } = args;
  const available = count?.status === "available" ? count.count : null;
  const summary = rows ? salesExcelSummary({ rows, rates: rates ?? {}, targets: workspace.targets, planMonth: args.planMonth, managerName: args.managerName }) : null;
  const notes: SalesNote[] = [];
  const note = (text: string, link: SalesNote["link"] = null) => notes.push({ text, link });
  if (rows === null) note("Сводка по менеджерам не показана: записей слишком много или их не удалось прочитать целиком. Выберите месяц.");
  if (!summary && count?.status === "unavailable") note("Не удалось посчитать продажи.");
  if (summary && filtered) note("Сводка учитывает выбранные фильтры.");
  if (available && available.undated > 0) note(`Без даты продажи — ${records(available.undated)}: в отчёт месяца не входят.`, { href: args.undatedHref, label: "Показать" });
  if (workspace.withdrawn.count > 0) note(`Отказ — ${records(workspace.withdrawn.count)}: в «Факт» не входят, их оплаты есть в «Сумме поступлений».`);
  if (summary && summary.missingRates.length > 0) {
    note(`Нет курса ${summary.missingRates.join(" и ")} — эти оплаты не переведены в KGS.${args.rateEditable ? " Задайте курс кнопкой «Курс EVO»." : ""}`);
  }
  if (summary && summary.paidUnknown > 0) note(`Оплата не указана — ${records(summary.paidUnknown)}: в поступления не вошли.`);
  return {
    summary,
    sales: summary ? null : filtered ? null : available?.sales ?? null,
    rates: { date: args.ratesUpdatedAt ? short.format(new Date(args.ratesUpdatedAt)) : null,
      items: SALES_RATE_CURRENCIES.map((currency) => ({ currency, kgs: rates?.[currency] ?? null })) },
    notes,
  };
}
