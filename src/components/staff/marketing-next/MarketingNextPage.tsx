"use client";

import { PageShell, SectionTabs } from "@/components/kit";
import { LookerReportNext } from "@/components/staff/reports-next/LookerReportNext";

import { ChannelsNext } from "./ChannelsNext";
import { ChineseLessonNext } from "./ChineseLessonNext";
import { LeadsNext } from "./LeadsNext";
import { MarketingPeriodBar } from "./MarketingPeriodBar";
import { OverviewNext } from "./OverviewNext";
import type { MarketingNextProps } from "./marketing-next-types";

/** Холст отчёта «Маркетинга» (замер 31.12.2026: 1460×820 и 24 px полоса страниц). Изменится макет отчёта — изменить здесь. */
const REPORT_CANVAS = { width: 1460, height: 820, footer: 24 };

/**
 * «Маркетинг»: рамка страницы, вкладки-ссылки «Обзор · Каналы · Лиды · Отчёты · Китайский» (отчётов — только при подключённой ссылке),
 * период и содержимое вкладки. Читает и проверяет права страница (`marketing/page.tsx`: только настоящий администратор); сюда
 * приходят готовые данные. На вкладке «Отчёты» периода нет — даты выбираются внутри отчёта.
 */
export function MarketingNextPage({ view, meta, tabs, period, body }: MarketingNextProps) {
  return (
    <PageShell title="Маркетинг" testId="v3-marketing" meta={meta}>
      {/* `min-w-0`: без него ряд вкладок задаёт ширину всей колонки страницы, и на узком окне содержимое обрезается. */}
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <SectionTabs label="Разделы маркетинга" tabs={tabs} value={view} />
        {period ? <MarketingPeriodBar period={period} /> : null}
      </div>
      {body.kind === "overview" ? <OverviewNext body={body} /> : null}
      {body.kind === "channels" ? <ChannelsNext body={body} /> : null}
      {body.kind === "leads" ? <LeadsNext body={body} /> : null}
      {body.kind === "chinese" ? <ChineseLessonNext body={body} /> : null}
      {body.kind === "reports" ? <LookerReportNext reportKey="marketing" read={body.read} canManage retryHref={body.retryHref} canvas={REPORT_CANVAS} /> : null}
    </PageShell>
  );
}
