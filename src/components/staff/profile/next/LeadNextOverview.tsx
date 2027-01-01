import { Suspense, type ReactNode } from "react";

import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

import { LeadFields } from "../card/LeadFields";
import type { LeadNextSource } from "../card/lead-card-types";
import { LeadFeedColumn } from "./LeadFeedColumn";
import { LeadSideFacts, LeadSideFactsLoader } from "./LeadSideFacts";

/**
 * Левая колонка. В две колонки - одна прокрутка: при любой высоте карточек страница не прокручивается; отступы 6 px и
 * `scroll-py` не дают обрезать рамку фокуса. В одну колонку обёртки нет (`contents`): на экране телефон и шаг, переписка,
 * поля (`order`; клавиатура там идёт по разметке — поля раньше переписки).
 */
const SIDE = "contents focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring @4xl:col-start-1 "
  + "@4xl:row-start-1 @4xl:-mx-1.5 @4xl:block @4xl:min-h-0 @4xl:scroll-py-2 @4xl:space-y-4 @4xl:self-stretch @4xl:overflow-y-auto "
  + "@4xl:rounded-card @4xl:px-1.5 @4xl:pb-4";

/** Строка «Источник» — той же высоты, что строки полей (`FIELD_ROW`). */
function Row({ term, children }: Readonly<{ term: string; children: ReactNode }>) {
  return (
    <div className="grid min-h-8 grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-2">
      <span className="t-caption text-fg-2">{term}</span>
      <div className="min-w-0 break-words t-body-compact text-fg">{children}</div>
    </div>
  );
}

/** «Источник» с датой и «Откуда узнал» (своё чтение, с «Указать/Исправить»). */
function SourceRows({ source }: Readonly<{ source: LeadNextSource["source"] }>) {
  return (
    <div className="grid gap-0.5" data-testid="v3-lead-source">
      <Row term="Источник">
        {source.label}
        {source.arrived ? <span className="text-fg-2"> · <time dateTime={source.arrived.iso} className="font-mono tabular-nums">{source.arrived.label}</time></span> : null}
      </Row>
      {source.channel ? <Row term="Откуда узнал">{source.channel}</Row> : null}
    </div>
  );
}

/**
 * «Обзор» лида: слева телефон, следующий шаг и поля, справа переписка или заметки и события. В две колонки обе доходят до
 * низа окна (`data-profile-fill`). `footer` — «Анкета» лида с делом, под полями.
 */
export function LeadNextOverview({ source, footer = null }: Readonly<{ source: LeadNextSource; footer?: ReactNode }>) {
  const feed = <LeadFeedColumn feed={source.feed} />;
  return (
    <div
      className="grid grid-cols-1 items-start gap-4 @4xl:min-h-0 @4xl:flex-1 @4xl:grid-cols-[minmax(0,21rem)_minmax(0,1fr)] @4xl:grid-rows-[minmax(0,1fr)]"
      data-profile-fill
      data-testid="v3-lead-overview"
    >
      <div role="region" aria-label="Контакт и поля лида" tabIndex={0} className={SIDE}>
        <Card role="region" aria-label="Контакт и следующий шаг" className="order-1" data-testid="v3-lead-side">
          {/* Один столбец с нулевым минимумом: длинное слово или ссылка в шаге не растягивает колонку (№63). */}
          <CardContent className="grid grid-cols-1 gap-3">
            {source.contact}
            <div className="border-t border-border pt-3">{source.step}</div>
            <div className="border-t border-border pt-3">{source.handoff}</div>
          </CardContent>
        </Card>
        <Card role="region" aria-label="Поля лида" className="order-3">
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
        {footer ? <div className="order-3 min-w-0">{footer}</div> : null}
      </div>
      <div className="order-2 flex min-w-0 flex-col @4xl:col-start-2 @4xl:row-start-1 @4xl:min-h-0 @4xl:self-stretch">
        {source.chat ? source.chat(feed, source.task) : feed}
      </div>
    </div>
  );
}
