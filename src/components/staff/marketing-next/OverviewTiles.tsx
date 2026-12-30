import { StatTile } from "@/components/kit";
import type { MarketingOverview } from "@/lib/marketing-contract";
import { costPerLead, formatMinor, formatPerLead, priceHeadline, spendCoverage } from "@/lib/marketing-view";

import { leadsWord, n, shortSpan } from "./marketing-next-format";

type Coverage = ReturnType<typeof spendCoverage>;

/**
 * Крупное число цены, его подпись и основание под ним. «Не меньше» — нижняя граница: либо в знаменателе вместе с
 * неизвестными, либо расход записан не за все дни периода (настоящий расход не меньше записанного, значит и цена не ниже).
 * Слово стоит в подписи, а не перед числом: рядом с суммой оно не помещается в плитку на узком ноутбуке.
 */
function price(overview: MarketingOverview, coverage: Coverage): Readonly<{ label: string; value: string | null; hint: string }> {
  const label = "Цена лида из рекламы";
  const cost = costPerLead(overview);
  if (cost.status === "no_spend") return { label, value: null, hint: overview.spend.partiallyOverlapping.length ? "расход на другие даты" : "расход не записан" };
  if (cost.status === "mixed_currencies") return { label, value: null, hint: "расход в разных валютах" };
  const headline = priceHeadline(cost);
  if (!headline) return { label, value: null, hint: "мало лидов из рекламы" };
  const { level, currency } = headline;
  const gap = coverage !== null && !coverage.full;
  const unknown = level.key === "with_unknown";
  const basis = unknown ? (gap ? "с неизвестными" : "если все без источника — из рекламы") : `${leadsWord(level.leads)}${gap ? "" : " из рекламы"}`;
  return { label: unknown || gap ? "Цена лида, не меньше" : label, value: formatPerLead(level.perLeadMinor!, currency), hint: gap ? `${basis} · расход неполный` : basis };
}

/** Подпись под расходом: записан за весь период, только за часть (какую) или не записан. */
function spendHint(overview: MarketingOverview, coverage: Coverage): string {
  if (!coverage) return overview.spend.partiallyOverlapping.length ? "есть записи на другие даты" : "не записан";
  if (coverage.full) return "записан вручную";
  return coverage.contiguous ? `только за ${shortSpan(coverage.from, coverage.to)}` : "не за все дни периода";
}

/**
 * Пять чисел периода: лиды, сколько из них дошли до договора, все договоры по дате (они в основном не из этих лидов),
 * расход и цена лида. Значения те же, что у таблиц «Каналов» — из одного чтения; нет значения — «—».
 */
export function OverviewTiles({ overview, range, leadsHref, contractLeadsHref }: Readonly<{ overview: MarketingOverview; range: Readonly<{ from: string; to: string }>; leadsHref: string; contractLeadsHref: string }>) {
  const { cohort, sales, spend } = overview;
  const { contract, paid } = cohort.totals;
  const spent = spend.insideTotals.length ? spend.insideTotals.map((total) => formatMinor(total.amountMinor, total.currency)).join(" · ") : null;
  const coverage = spendCoverage(overview, range);
  const cost = price(overview, coverage);
  return (
    <div className="grid grid-cols-2 gap-3 @2xl:grid-cols-3 @4xl:grid-cols-5 [overflow-wrap:anywhere]" data-testid="marketing-tiles">
      <StatTile label="Лиды" value={n(cohort.total)} hint={`открыты ${n(cohort.openCount)}`} href={leadsHref} />
      {/* Оплата не часть договоров: лид мог оплатить без даты договора, поэтому «из всех». */}
      <StatTile label="Из них с договором" value={n(contract)} hint={contract === 0 && paid === 0 && sales.total > 0 ? "договоры периода не из них" : `из всех лидов оплатили ${n(paid)}`} href={contractLeadsHref} />
      <StatTile label="Договоры за период" value={n(sales.total)} hint="по дате договора" />
      <StatTile label="Расход на рекламу" value={spent} hint={spendHint(overview, coverage)} />
      <StatTile label={cost.label} value={cost.value} hint={cost.hint} />
    </div>
  );
}
