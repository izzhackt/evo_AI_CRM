/**
 * Файл расходов за период: CSV (для Excel с русскими настройками — «;» и BOM) и XLSX с листом итогов. В файле только
 * действующие записи: отменённые не должны попадать в сумму колонки.
 */
import { EXPENSE_SOURCE_NOTE, type ExpensesJournal } from "./finance-expenses-contract.ts";
import { xlsxWorkbook, type XlsxCell, type XlsxSheet } from "./xlsx-workbook.ts";

const HEAD = ["Дата оплаты", "Расход с", "Расход по", "Категория", "Кому", "За что", "Направление", "Кампания",
  "Сумма", "Валюта", "За выбранный период", "За период в сомах по курсу EVO", "Внёс(ла)", "Откуда"] as const;
const WIDTH = [13, 12, 12, 30, 28, 36, 16, 18, 14, 8, 20, 30, 20, 16] as const;

function rows(journal: ExpensesJournal): XlsxCell[][] {
  const label = new Map(journal.categories.map((category) => [category.id, category.label]));
  return journal.entries.filter((entry) => !entry.cancelledAt).map((entry) => [
    { date: entry.paidOn }, { date: entry.periodStart }, { date: entry.periodEnd }, label.get(entry.categoryId) ?? "",
    entry.counterparty, entry.description, entry.direction, entry.campaign, entry.amountMinor / 100, entry.currency,
    entry.shareMinor / 100, entry.shareKgsMinor === null ? null : entry.shareKgsMinor / 100, entry.createdByName,
    EXPENSE_SOURCE_NOTE[entry.source] || "журнал",
  ]);
}

/** Значение, начинающееся с «=», «+», «-» или «@», таблица приняла бы за формулу. */
const safe = (value: string) => /^[=+\-@\t\r]/u.test(value) ? `'${value}` : value;
function csvCell(value: XlsxCell): string {
  const text = value === null ? "" : typeof value === "number" ? value.toFixed(2).replace(".", ",")
    : typeof value === "string" ? safe(value) : value.date.split("-").reverse().join(".");
  return `"${text.replaceAll('"', '""')}"`;
}

export function expensesCsv(journal: ExpensesJournal): Uint8Array {
  const lines = [HEAD.map((title) => csvCell(title)), ...rows(journal).map((row) => row.map(csvCell))].map((row) => row.join(";"));
  return new TextEncoder().encode(`\uFEFF${lines.join("\r\n")}\r\n`);
}

export function expensesXlsx(journal: ExpensesJournal): Uint8Array {
  const list: XlsxSheet = { name: "Расходы", columns: HEAD.map((title, i) => ({ title, width: WIDTH[i] })), rows: rows(journal) };
  const totals: XlsxSheet = {
    name: "Итоги", columns: [{ title: "Категория", width: 34 }, { title: "Валюта", width: 8 }, { title: "Сумма за период", width: 18 }],
    rows: [...journal.byCategory.map((row) => [row.label, row.currency, row.amountMinor / 100] as XlsxCell[]),
      ...journal.totals.map((row) => ["Всего", row.currency, row.amountMinor / 100] as XlsxCell[]),
      ["Всего в сомах по курсу EVO", "KGS", journal.totalKgsMinor / 100],
      ...journal.currenciesWithoutRate.map((code) => ["Без курса EVO, в сомы не вошло", code, null] as XlsxCell[])],
  };
  return xlsxWorkbook([list, totals]);
}
