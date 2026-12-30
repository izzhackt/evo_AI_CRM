/**
 * «Курс EVO» отчёта продаж (владелец 11.12.2026, миграция 427; RUB, KZT и CNY — 499): один курс на валюту, «1 USD = 87,5 KGS». Задаёт тот, кто задаёт
 * план; по нему считается долг продажи, оплаченной в KGS по договору в USD или EUR. Сумма «Оплачено в валюте договора», введённая
 * менеджером, главнее курса. База ничего не пересчитывает: пересчёт только здесь.
 */
/** USD, EUR и RUB участвуют в пересчёте продаж; KZT и CNY — в строке курсов отчёта, как в таблице отдела (499). */
export const SALES_RATE_CURRENCIES = ["USD", "EUR", "RUB", "KZT", "CNY"] as const;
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

/** День последнего изменения курса («2026-12-11T…») из того же ответа `staff_sales_fx_rates_v1`; нет — null. */
export function parseSalesEvoRatesUpdatedAt(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  const dates = value.flatMap((item) => {
    const raw = item && typeof item === "object" ? (item as Record<string, unknown>).updated_at : null;
    return typeof raw === "string" && Number.isFinite(Date.parse(raw)) ? [raw] : [];
  });
  return dates.sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
}

/** Курс для поля формы: «87,5» → 87.5; больше 4 знаков, ноль, больше 100 000 или не число — null. */
export function parseSalesRateInput(value: string | null | undefined): number | null {
  const text = (value ?? "").trim().replace(/\s+/gu, "").replace(",", ".");
  if (!/^\d{1,6}(\.\d{1,4})?$/u.test(text)) return null;
  const rate = Number(text);
  return rate > 0 && rate <= 100000 ? rate : null;
}

const rateNumber = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 4 });

/**
 * «1 USD = 87,5 KGS · EUR — не задан»; ни одного курса и ни одной оплаты в другой валюте — ничего. `shown` — валюты сумм,
 * переведённых на экране в сомы: их курс называется всегда.
 */
export function salesRateText(rates: SalesEvoRates | null, needed: boolean, shown: readonly string[] = []): string | null {
  if (rates === null) return needed ? "Курс EVO не прочитан: долг по оплате в другой валюте не посчитан." : null;
  // Долг считается в валютах продаж: USD и EUR называются всегда, RUB — когда задан; KZT и CNY — только если они на экране.
  const codes = SALES_RATE_CURRENCIES.filter((code) => code === "USD" || code === "EUR" || (Boolean(rates[code]) && (code === "RUB" || shown.includes(code))));
  const parts = codes.map((code) => (rates[code] ? `1 ${code} = ${rateNumber.format(rates[code]!)} KGS` : `${code} — не задан`));
  return needed || codes.some((code) => rates[code]) ? `Курс EVO: ${parts.join(" · ")}` : null;
}
