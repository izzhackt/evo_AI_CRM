import { parseSalesRateInput, type SalesRateCurrency } from "../../../lib/sales-evo-rate.ts";

/**
 * «Курс EVO»: странный курс переспрашивается перед сохранением (проверка 30.12.2026, №52) — он сразу пересчитывает долги.
 * Странный — отличается от прежнего больше чем на 20% или выходит за обычные границы сомов за единицу валюты.
 */
const USUAL: Readonly<Record<SalesRateCurrency, readonly [number, number]>> = {
  USD: [50, 150], EUR: [60, 170], RUB: [0.5, 2.5], KZT: [0.05, 0.5], CNY: [7, 20],
};
const JUMP = 0.2;
const shown = (rate: number) => String(rate).replace(".", ",");

/** Вопрос словами или null; неразборчивый ввод не спрашивается — его отклонит сохранение. */
export function salesRateDoubt(currency: SalesRateCurrency, typed: string, previous: number | undefined): string | null {
  const rate = parseSalesRateInput(typed);
  if (rate === null || rate === previous) return null;
  if (previous && Math.abs(rate - previous) / previous > JUMP) {
    return `Прежний курс 1 ${currency} = ${shown(previous)} сом. Сохранить ${shown(rate)}?`;
  }
  const [low, high] = USUAL[currency];
  return rate < low || rate > high ? `Обычно 1 ${currency} — от ${shown(low)} до ${shown(high)} сом. Сохранить ${shown(rate)}?` : null;
}
