import { studyCountryFromText, studyCountryName } from "../../study-countries.ts";
import type { OnecBatch, OnecItem } from "./model.ts";
import { xlsxWorkbook, type XlsxCell, type XlsxSheet } from "../../xlsx-workbook.ts";

/**
 * Файл для бухгалтера: листы «Оплаты», «Возвраты», «Договоры», «Контрагенты». В каждой строке — что сделать («Добавить»,
 * «Изменить», «Отменить») и постоянный код CRM, по которому запись узнаётся в следующий раз. Оплаты и договоры называют
 * свои договор и контрагента тем же кодом: у договора дела нет номера, а имена повторяются.
 */
export const ONEC_ACTION_WORDS = { new: "Добавить", changed: "Изменить", cancelled: "Отменить" } as const;

const date = (value: string | null): XlsxCell => (value ? { date: value } : null);
const money = (minor: number | null): XlsxCell => (minor === null ? null : minor / 100);
const todo = (item: OnecItem) => ONEC_ACTION_WORDS[item.action];
/** Страна дела — код (`CN`), в «Отчёте продаж» — слова: в файле всегда слова, незнакомый код не показываем. */
function country(value: string | null): XlsxCell {
  if (!value) return null;
  const code = studyCountryFromText(value);
  return (code && studyCountryName(code)) || (/^[A-Z]{2}$/u.test(value) ? null : value);
}

const payments = (name: string, items: readonly OnecItem[]): XlsxSheet => ({
  name,
  columns: [
    { title: "Что сделать", width: 13 }, { title: "Дата", width: 12 }, { title: "Контрагент", width: 34 }, { title: "Договор №", width: 14 },
    { title: "Сумма", width: 14 }, { title: "Валюта", width: 8 }, { title: "Назначение", width: 28 }, { title: "Код договора", width: 44 },
    { title: "Код контрагента", width: 44 }, { title: "Код CRM", width: 44 },
  ],
  rows: items.map((item) => [todo(item), date(item.date), item.counterpartyName, item.contractNumber, money(item.amountMinor), item.currency,
    item.purpose, item.contractKey, item.counterpartyKey, item.key]),
});

/** Листы файла из пакета; пустые листы тоже есть, чтобы у бухгалтера был один и тот же набор. */
export function onecSheets(batch: OnecBatch): XlsxSheet[] {
  const of = (type: OnecItem["type"]) => batch.items.filter((item) => item.type === type);
  const names = new Map(of("counterparty").map((item) => [item.key, item.name]));
  return [
    payments("Оплаты", of("payment")),
    payments("Возвраты", of("refund")),
    {
      name: "Договоры",
      columns: [
        { title: "Что сделать", width: 13 }, { title: "Номер", width: 14 }, { title: "Дата", width: 12 }, { title: "Контрагент", width: 34 },
        { title: "Сумма", width: 14 }, { title: "Валюта", width: 8 }, { title: "Страна", width: 14 }, { title: "Отказ", width: 8 },
        { title: "Код контрагента", width: 44 }, { title: "Код CRM", width: 44 },
      ],
      rows: of("contract").map((item) => [todo(item), item.number, date(item.date), item.counterpartyName ?? names.get(item.counterpartyKey ?? "") ?? null,
        money(item.amountMinor), item.currency, country(item.country), item.withdrawn ? "да" : null, item.counterpartyKey, item.key]),
    },
    {
      name: "Контрагенты",
      columns: [
        { title: "Что сделать", width: 13 }, { title: "Наименование", width: 34 }, { title: "Телефон", width: 18 }, { title: "Родитель", width: 30 },
        { title: "Телефон родителя", width: 18 }, { title: "Код CRM", width: 44 },
      ],
      rows: of("counterparty").map((item) => [todo(item), item.name, item.phone, item.parentName, item.parentPhone, item.key]),
    },
  ];
}

export const onecFileName = (batch: OnecBatch) => `EVO-1C-${batch.periodTo}-${batch.batchId.slice(0, 8)}.xlsx`;

export function onecFile(batch: OnecBatch): Readonly<{ filename: string; bytes: Uint8Array }> {
  return { filename: onecFileName(batch), bytes: xlsxWorkbook(onecSheets(batch)) };
}
