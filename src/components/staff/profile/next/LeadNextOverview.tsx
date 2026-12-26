import { Suspense, type ReactNode } from "react";

import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

import { LeadFields } from "../card/LeadFields";
import type { LeadNextSource } from "../card/lead-card-types";
import { FeedCard, FeedPager } from "./FeedCard";
import { LeadSideFacts, LeadSideFactsLoader } from "./LeadSideFacts";

/** «Лента» лида без переписки: одно поле ввода, заявки с сайта, записи и звонки; остальное - панелью «Ещё N». */
function LeadFeedCard({ source }: Readonly<{ source: LeadNextSource }>) {
  const { feed } = source;
  return (
    <FeedCard
      titleId="lead-feed-title"
      testId="v3-lead-feed"
      listTestId="v3-lead-feed-items"
      notices={feed.callsUnavailable}
      composer={feed.composer}
      extras={feed.submissions}
      rows={feed.rows}
      empty="Заметок пока нет."
      footer={<>
        {feed.callsShown !== null ? (
          <p className="border-t border-border pt-3 t-meta text-fg-2" data-testid="v3-calls-more">Показаны последние {feed.callsShown} звонков.</p>
        ) : null}
        <FeedPager olderHref={feed.olderHref} latestHref={feed.latestHref} />
      </>}
    />
  );
}

function Row({ term, children }: Readonly<{ term: string; children: ReactNode }>) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-baseline gap-2">
      <span className="t-caption text-fg-2">{term}</span>
      <div className="min-w-0 break-words t-body-compact text-fg">{children}</div>
    </div>
  );
}

/** «Источник» с датой и «Откуда узнал» (своё чтение, с «Указать/Исправить»). */
function SourceRows({ source }: Readonly<{ source: LeadNextSource["source"] }>) {
  return (
    <div className="grid gap-2" data-testid="v3-lead-source">
      <Row term="Источник">
        {source.label}
        {source.arrived ? <span className="text-fg-2"> · <time dateTime={source.arrived.iso} className="font-mono tabular-nums">{source.arrived.label}</time></span> : null}
      </Row>
      {source.channel ? <Row term="Откуда узнал">{source.channel}</Row> : null}
    </div>
  );
}

/**
 * «Обзор» лида: слева телефон, следующий шаг и поля, справа лента с перепиской или без неё. На телефоне порядок такой:
 * телефон и шаг, лента, поля.
 */
export function LeadNextOverview({ source }: Readonly<{ source: LeadNextSource }>) {
  const feed = <LeadFeedCard source={source} />;
  return (
    <div className="grid grid-cols-1 items-start gap-4 @4xl:grid-cols-[minmax(0,21rem)_minmax(0,1fr)] @4xl:grid-rows-[auto_1fr]" data-testid="v3-lead-overview">
      <Card role="region" aria-label="Контакт и следующий шаг" className="@4xl:col-start-1 @4xl:row-start-1" data-testid="v3-lead-side">
        <CardContent className="grid gap-3">
          {source.contact}
          <div className="border-t border-border pt-3">{source.step}</div>
          <div className="border-t border-border pt-3">{source.handoff}</div>
        </CardContent>
      </Card>
      <div className="min-w-0 @4xl:col-start-2 @4xl:row-span-2 @4xl:row-start-1">
        {source.chat ? source.chat(feed, source.task) : feed}
      </div>
      <Card role="region" aria-label="Поля лида" className="@4xl:col-start-1 @4xl:row-start-2">
        <CardContent>
          <LeadFields
            conditions={source.conditions}
            readOnly={source.conditionsReadOnly}
            today={source.today}
            contractHref={source.contractHref}
            before={source.owner}
            middle={<SourceRows source={source.source} />}
            moreExtra={source.hasInterest ? (
              <Suspense fallback={<Skeleton className="h-16 w-full rounded-card" />}>
                <LeadSideFactsLoader source={source} />
              </Suspense>
            ) : <LeadSideFacts source={source} interest={null} />}
            actions={source.payment}
          />
        </CardContent>
      </Card>
    </div>
  );
}
