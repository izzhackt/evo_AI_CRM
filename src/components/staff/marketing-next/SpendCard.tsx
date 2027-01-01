import { WidgetCard } from "@/components/kit";
import type { MarketingOverview, SpendRow } from "@/lib/marketing-contract";
import { formatMinor, nextSpendStart } from "@/lib/marketing-view";
import { MarketingSpendCancel } from "@/components/staff/marketing/MarketingSpendCancel";

import { CostLevels } from "./CostLevels";
import { dayText } from "./marketing-next-format";
import { SpendAddSheet } from "./SpendAddSheet";

const periodText = (row: Pick<SpendRow, "periodStart" | "periodEnd">) =>
  row.periodStart === row.periodEnd ? dayText(row.periodStart) : `${dayText(row.periodStart)} — ${dayText(row.periodEnd)}`;

function SpendList({ rows, testId, cancelIds }: Readonly<{ rows: readonly SpendRow[]; testId: string; cancelIds: Readonly<Record<string, string>> }>) {
  return (
    <ul className="divide-y divide-border border-y border-border" data-testid={testId}>
      {rows.map((row) => (
        <li key={row.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2" data-spend-id={row.id}>
          <div className="min-w-0">
            <p className="t-body-compact text-fg">
              <span className="tabular-nums">{formatMinor(row.amountMinor, row.currency)}</span>
              <span className="text-fg-3"> · {periodText(row)}{row.campaign ? ` · ${row.campaign}` : ""}</span>
            </p>
            {row.note ? <p className="t-meta text-fg-3">{row.note}</p> : null}
          </div>
          <MarketingSpendCancel spendId={row.id} requestId={cancelIds[row.id] ?? row.id} />
        </li>
      ))}
    </ul>
  );
}

/**
 * «Расход на рекламу» — цена лида по уровням и записи расхода с «Отменить» (с подтверждением). Сумма периода — в плитке
 * выше. В неё входят только записи, целиком лежащие в периоде; пересекающиеся частично названы отдельно и не делятся по дням.
 * Карточка есть, только когда есть записи; без них расход записывают из «Что сделать».
 */
export function SpendCard({ overview, period, addId, cancelIds }: Readonly<{
  overview: MarketingOverview;
  period: Readonly<{ from: string; to: string }>;
  addId: string;
  cancelIds: Readonly<Record<string, string>>;
}>) {
  const { spend } = overview;
  return (
    <WidgetCard
      title="Расход на рекламу"
      help="Расход на Instagram-рекламу, записанный вручную. Цена лида: по метке — лиды с меткой рекламы; со слов клиента — все лиды «Instagram — реклама»; включая неизвестные — и лиды без источника."
      actions={<SpendAddSheet requestId={addId} defaultStart={nextSpendStart(overview, period)} defaultEnd={period.to} />}
    >
      <div data-testid="marketing-spend" className="grid gap-4">
        <CostLevels overview={overview} />
        {spend.insidePeriod.length ? <SpendList rows={spend.insidePeriod} testId="marketing-spend-inside" cancelIds={cancelIds} /> : null}
        {spend.partiallyOverlapping.length ? (
          <div className="grid gap-1">
            <p className="t-body-compact text-fg-2">Заходят за края периода (не входят в сумму и цену):</p>
            <SpendList rows={spend.partiallyOverlapping} testId="marketing-spend-partial" cancelIds={cancelIds} />
          </div>
        ) : null}
      </div>
    </WidgetCard>
  );
}
