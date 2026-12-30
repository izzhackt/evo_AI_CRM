import { salesConvertMinor, type SalesEvoRates } from "./sales-evo-rate.ts";

/** Сумма в сотых долях и её валюта. */
export type MoneySum = Readonly<{ currency: string; minor: string }>;

/** Сомы в карточке дела записаны и как KGS, и как SOM: валюту запланированного платежа печатают руками. */
const isSom = (currency: string) => currency === "KGS" || currency === "SOM";

const whole = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 });

/**
 * «≈ 52 500 сом» по «Курсу EVO» — подсказка рядом с суммой, в базе она не хранится. Суммы разных валют складываются уже в сомах.
 * null — подсказать нечего или нельзя: всё и так в сомах, нет курса хотя бы одной валюты, либо среди нескольких сумм есть
 * переплата (долг в одной валюте переплатой в другой не гасится).
 */
export function kgsHint(sums: readonly MoneySum[], rates: SalesEvoRates | null | undefined): string | null {
  if (!rates || sums.every((sum) => isSom(sum.currency))) return null;
  if (sums.length > 1 && sums.some((sum) => sum.minor.startsWith("-"))) return null;
  let total = 0;
  for (const sum of sums) {
    const kgs = salesConvertMinor(Number(sum.minor), isSom(sum.currency) ? "KGS" : sum.currency, "KGS", rates);
    if (kgs === null || !Number.isFinite(kgs)) return null;
    total += kgs;
  }
  const som = Math.round(Math.abs(total) / 100);
  return som === 0 ? null : `≈ ${total < 0 ? "−" : ""}${whole.format(som)}\u00a0сом`;
}

/** Сумма из поля формы («1500», «600,50») в сотых; пока введено не число — null. */
export function amountInputMinor(value: string): string | null {
  const match = /^(\d{1,12})(?:[.,](\d{1,2}))?$/u.exec(value.trim());
  return match ? (BigInt(match[1]) * BigInt(100) + BigInt((match[2] ?? "").padEnd(2, "0"))).toString() : null;
}
