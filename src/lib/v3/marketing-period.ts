/**
 * Окно периода «Маркетинга». Отличается от общего в одном: «месяц» — календарный, а не скользящие 30 дней, плюс «Прошлый месяц».
 * Расход на рекламу вносят за месяц; в скользящем окне запись, сделанная сегодня, уже завтра выходила бы за его начало и выпадала
 * из цены лида. Определения чисел не меняются — только какие даты показаны. Остальные периоды — общий `resolvePeriod`.
 */
import { previousMonthRange } from "@/lib/marketing-view";
import { resolvePeriod, type PeriodKey } from "@/lib/v3/funnel-source";

export type MarketingPeriodKey = PeriodKey | "last_month";
export type MarketingPeriod = Readonly<{ key: MarketingPeriodKey; from: string; to: string; today: string }>;

export const MARKETING_PERIODS: readonly Readonly<{ key: MarketingPeriodKey; title: string }>[] = [
  { key: "today", title: "Сегодня" },
  { key: "yesterday", title: "Вчера" },
  { key: "week", title: "Неделя" },
  { key: "month", title: "Этот месяц" },
  { key: "last_month", title: "Прошлый месяц" },
  { key: "custom", title: "Период" },
];

export function resolveMarketingPeriod(raw: Readonly<{ period?: string; from?: string; to?: string }>): MarketingPeriod {
  const base = resolvePeriod(raw);
  if (raw.period === "last_month") return { key: "last_month", today: base.today, ...previousMonthRange(base.today) };
  return base.key === "month" ? { key: "month", today: base.today, from: `${base.today.slice(0, 7)}-01`, to: base.today } : base;
}
