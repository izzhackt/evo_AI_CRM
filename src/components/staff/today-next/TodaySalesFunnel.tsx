import { cn } from "@/lib/utils";
import { SALES_PERIOD_WORDS, SALES_STEPS, SALES_STEP_WORDS, salesShare, type SalesCounts, type SalesPeriod, type SalesStep } from "@/lib/v3/today-sales";

import { TodayViewLink } from "./TodayViewLink";

const CELL = "flex h-full w-full min-w-0 flex-col items-start gap-0.5 rounded-card p-2 text-left";

/**
 * Крупные числа одной воронкой: конверсия, потом шаги от лидов до передачи. Число — ссылка на этих лидов; у нуля нажимать нечего.
 * Процент — доля от лидов, на маленькой базе его нет. Сравнение — только у лидов и только когда прошлый период не пуст.
 */
export function TodaySalesFunnel({ counts, period, href }: Readonly<{ counts: SalesCounts; period: SalesPeriod; href: (step: SalesStep) => string }>) {
  const conversion = salesShare(counts.handed, counts.leads);
  return (
    <div className="grid min-w-0 gap-x-4 gap-y-3 @4xl:grid-cols-[10rem_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-0.5 p-2 @4xl:border-r @4xl:border-border" data-sales-conversion="">
        <span className="t-label text-fg-2">Конверсия</span>
        <span className={cn("v3-soft-figure tabular-nums", conversion === null && "text-fg-3")}>{conversion ?? "—"}</span>
        <span className="t-meta text-fg-3">{conversion === null ? "меньше 10 лидов" : `переданы ${counts.handed} из ${counts.leads}`}</span>
      </div>
      <ol aria-label="Воронка лидов" className="grid min-w-0 grid-cols-2 gap-x-2 gap-y-3 @xl:grid-cols-3 @4xl:grid-cols-5">
        {SALES_STEPS.map((step) => {
          const value = counts[step];
          const share = step === "leads" ? null : salesShare(value, counts.leads);
          const note = step === "leads" ? (counts.previous > 0 ? `${SALES_PERIOD_WORDS[period].previous}: ${counts.previous}` : null) : share;
          const width = counts.leads > 0 ? Math.round((value / counts.leads) * 100) : 0;
          const content = (
            <>
              <span className="max-w-full truncate t-label text-fg-2">{SALES_STEP_WORDS[step]}</span>
              <span className={cn("v3-soft-figure tabular-nums", value === 0 && "text-fg-3")}>{value}</span>
              <span className="min-h-4 max-w-full truncate t-meta text-fg-3">{note}</span>
              <span aria-hidden="true" className="mt-1 block h-1.5 w-full rounded-full bg-bg"><span className="block h-full rounded-full bg-fg-2" style={{ width: `${width}%` }} /></span>
            </>
          );
          return (
            <li key={step} className="min-w-0" data-sales-step={step}>
              {value === 0 ? <div className={CELL}>{content}</div> : <TodayViewLink href={href(step)} className={cn(CELL, "hover:bg-surface-2")}>{content}<span className="sr-only">: показать лидов</span></TodayViewLink>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
