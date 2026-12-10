/**
 * «Курс EVO» отчёта продаж (владелец 11.12.2026, миграция 427): один курс на валюту, «1 USD = 87,5 KGS». Задаёт тот, кто задаёт
 * план; по нему считается долг продажи, оплаченной в KGS по договору в USD или EUR. Сумма «Оплачено в валюте договора», введённая
 * менеджером, главнее курса. База ничего не пересчитывает: пересчёт только здесь.
 */
export const SALES_RATE_CURRENCIES = ["USD", "EUR"] as const;
export type SalesRateCurrency = (typeof SALES_RATE_CURRENCIES)[number];
/** KGS за 1 единицу валюты; нет ключа — курс не задан. */
export type SalesEvoRates = Readonly<Partial<Record<SalesRateCurrency, number>>>;

const isRateCurrency = (value: unknown): value is SalesRateCurrency => SALES_RATE_CURRENCIES.includes(value as SalesRateCurrency);
const kgsPerUnit = (currency: string, rates: SalesEvoRates): number | null => (currency === "KGS" ? 1 : isRateCurrency(currency) ? rates[currency] ?? null : null);

/** Сумма (в сотых) из одной валюты в другую через KGS по курсу EVO; нет курса одной из валют — null. */
export function salesConvertMinor(minor: number, from: string, to: string, rates: SalesEvoRates): number | null {
  if (from === to) return minor;
  const fromRate = kgsPerUnit(from, rates);
  const toRate = kgsPerUnit(to, rates);
  return fromRate && toRate ? Math.round((minor * fromRate) / toRate) : null;
}

/** Ответ `staff_sales_fx_rates_v1`: терпимое чтение (лишние ключи и незнакомые валюты пропускаются); не массив — null. */
export function parseSalesEvoRates(value: unknown): SalesEvoRates | null {
  if (!Array.isArray(value)) return null;
  const rates: Partial<Record<SalesRateCurrency, number>> = {};
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const { currency, kgs_per_unit: raw } = item as Record<string, unknown>;
    const rate = typeof raw === "string" && /^\d{1,6}(\.\d{1,4})?$/u.test(raw) ? Number(raw) : NaN;
    if (isRateCurrency(currency) && rate > 0) rates[currency] = rate;
  }
  return rates;
}

/** Курс для поля формы: «87,5» → 87.5; больше 4 знаков, ноль, больше 100 000 или не число — null. */
export function parseSalesRateInput(value: string | null | undefined): number | null {
  const text = (value ?? "").trim().replace(/\s+/gu, "").replace(",", ".");
  if (!/^\d{1,6}(\.\d{1,4})?$/u.test(text)) return null;
  const rate = Number(text);
  return rate > 0 && rate <= 100000 ? rate : null;
}
