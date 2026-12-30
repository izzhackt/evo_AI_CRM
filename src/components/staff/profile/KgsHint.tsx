import { kgsHint, type MoneySum } from "@/lib/money-kgs";
import type { SalesEvoRates } from "@/lib/sales-evo-rate";

/** Мелкая подпись «≈ 52 500 сом» рядом с суммой (владелец 30.12.2026). Нечего показать — ничего. */
export function KgsHint({ sums, rates }: Readonly<{ sums: readonly MoneySum[]; rates: SalesEvoRates | null }>) {
  const text = kgsHint(sums, rates);
  return text ? <span className="whitespace-nowrap font-mono t-meta font-normal tabular-nums text-fg-3" data-kgs-hint="">{text}</span> : null;
}
