import { isEmptyOverview } from "@/lib/marketing-view";

import { ChannelsCard } from "./ChannelsCard";
import { EmptyPeriod, OverviewProblem } from "./OverviewStates";
import { SalesCard } from "./SalesCard";
import type { MarketingChannelsBody } from "./marketing-next-types";

/** «Каналы» — полные таблицы: что стало с лидами по «Откуда узнал» и все договоры периода по дате договора. */
export function ChannelsNext({ body }: Readonly<{ body: MarketingChannelsBody }>) {
  const { read } = body;
  if (read.status !== "available") return <OverviewProblem status={read.status} retryHref={body.retryHref} />;
  const { overview } = read;
  return (
    <div className="grid min-w-0 gap-4" data-testid="marketing-channels">
      {isEmptyOverview(overview) ? <EmptyPeriod /> : (
        <>
          <ChannelsCard overview={overview} unknownHref={body.unknownHref} />
          <SalesCard overview={overview} />
        </>
      )}
    </div>
  );
}
