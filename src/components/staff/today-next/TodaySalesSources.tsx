import {
  SALES_SOURCES, SALES_TOTAL_SOURCES, SALES_SOURCE_WORDS, salesCounts, salesShare,
  type SalesOwner, type SalesPeriod, type SalesRow, type SalesSourceFilter,
} from "@/lib/v3/today-sales";

import { plural } from "../queue/bulk-run";

const LEADS = { one: "лид", few: "лида", many: "лидов" } as const;
const CHIP = "v3-choice flex min-h-11 flex-col items-start justify-center rounded-ctl px-3 py-1 text-left hover:bg-surface-2";

/**
 * Воронки — источники лидов: у каждого сразу лиды и конверсия в передачу, нажатие открывает его шаги ниже. «Вне итога» —
 * карточки, заведённые телефонией. Источник без лидов за период не показывается, пока не выбран.
 */
export function TodaySalesSources({ rows, period, owner, selected, onSelect }: Readonly<{
  rows: readonly SalesRow[];
  period: SalesPeriod;
  owner: SalesOwner;
  selected: SalesSourceFilter;
  onSelect: (source: SalesSourceFilter) => void;
}>) {
  const chip = (source: SalesSourceFilter) => {
    const counts = salesCounts(rows, period, owner, source);
    if (source !== "total" && source !== selected && counts.leads === 0) return null;
    const conversion = salesShare(counts.handed, counts.leads);
    return (
      <button key={source} type="button" aria-pressed={source === selected} onClick={() => onSelect(source)} className={CHIP} data-sales-source={source}>
        <span className="t-label text-fg">{SALES_SOURCE_WORDS[source]}</span>
        <span className="t-meta tabular-nums text-fg-3">{counts.leads} {plural(counts.leads, LEADS)}{conversion === null ? "" : ` · конверсия ${conversion}`}</span>
      </button>
    );
  };
  const outside = SALES_SOURCES.filter((source) => !SALES_TOTAL_SOURCES.includes(source)).map(chip).filter(Boolean);
  return (
    <div role="group" aria-label="Воронки по источникам" className="flex min-w-0 flex-wrap items-center gap-1">
      {chip("total")}
      {SALES_TOTAL_SOURCES.map(chip)}
      {outside.length ? (
        <div className="flex items-center gap-1">
          <span className="ml-2 t-meta text-fg-3">вне итога:</span>
          {outside}
        </div>
      ) : null}
    </div>
  );
}
