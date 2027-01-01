import { hasSpendRecords, isEmptyOverview } from "@/lib/marketing-view";

import { ContactsCard } from "./ContactsCard";
import { HeardCard } from "./HeardCard";
import { EmptyPeriod, OverviewProblem } from "./OverviewStates";
import { OverviewTiles } from "./OverviewTiles";
import { SpendAddSheet } from "./SpendAddSheet";
import { SpendCard } from "./SpendCard";
import { TodoCard } from "./TodoCard";
import type { MarketingOverviewBody } from "./marketing-next-types";

/**
 * «Обзор» маркетинга: пять чисел периода, что сделать, откуда лиды (каналы связи и «откуда узнали»), расход с ценой лида.
 * Подробные таблицы — во вкладке «Каналы». Чтение то же (`readMarketingOverview`).
 */
export function OverviewNext({ body }: Readonly<{ body: MarketingOverviewBody }>) {
  const { read } = body;
  if (read.status !== "available") return <OverviewProblem status={read.status} retryHref={body.retryHref} />;
  const { overview } = read;
  return (
    <div className="@container grid min-w-0 gap-4" data-testid="marketing-overview">
      {isEmptyOverview(overview)
        ? <EmptyPeriod lastMonthHref={body.lastMonthHref} extra={<SpendAddSheet label="Записать расход" requestId={body.addId} defaultStart={body.range.from} defaultEnd={body.range.to} />} />
        : <OverviewTiles overview={overview} range={body.range} leadsHref={body.leadsHref} contractLeadsHref={body.contractLeadsHref} />}
      <TodoCard overview={overview} body={body} />
      {overview.cohort.total > 0 ? (
        <div className="grid min-w-0 gap-4 @4xl:grid-cols-2">
          <ContactsCard overview={overview} />
          <HeardCard overview={overview} channelsHref={body.channelsHref} />
        </div>
      ) : null}
      {hasSpendRecords(overview) ? <SpendCard overview={overview} period={body.range} addId={body.addId} cancelIds={body.cancelIds} /> : null}
    </div>
  );
}
