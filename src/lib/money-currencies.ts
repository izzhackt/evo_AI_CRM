/**
 * Валюты денег, которые сотрудники вводят руками: продажа и её отчёт (174/181/184), договор и оплаты прямого
 * студента, расходы маркетинга. Один список (правило владельца 04.12.2026: один источник правды); экраны
 * берут его отсюда. Порядок — порядок в выпадающих списках. Продажа и её отчёт добавляют к нему RUB
 * (`SALES_CURRENCIES`, 499).
 */
export const MONEY_CURRENCIES = ["USD", "EUR", "KGS"] as const;
export type MoneyCurrency = (typeof MONEY_CURRENCIES)[number];

export function isMoneyCurrency(value: string): value is MoneyCurrency {
  return (MONEY_CURRENCIES as readonly string[]).includes(value);
}

/**
 * Список валют для правки записи: старый код вне списка (например, `SOM`) остаётся последним вариантом, иначе поле
 * молча подменило бы валюту при правке названия или срока.
 */
export function moneyCurrencyChoices(recorded: string | null): readonly string[] {
  return recorded && !isMoneyCurrency(recorded) ? [...MONEY_CURRENCIES, recorded] : MONEY_CURRENCIES;
}
