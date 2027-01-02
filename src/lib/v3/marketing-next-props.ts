import { randomUUID } from "node:crypto";

import type { MarketingNextProps } from "@/components/staff/marketing-next/marketing-next-types";
import { marketingLeadFilterParams, NO_MARKETING_FILTERS, type MarketingLeadFilters, type SpendRow } from "@/lib/marketing-contract";
import { marketingHref, MARKETING_VIEWS, RECENT_DAYS_FOR_SIGNAL, shiftIsoDate, type MarketingView } from "@/lib/marketing-view";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import type { ReportLinkRead } from "@/lib/report-link-contract";
import { periodLabel } from "@/lib/v3/funnel-source";
import { MARKETING_PERIODS, type MarketingPeriod } from "@/lib/v3/marketing-period";
import { readChineseLessonStaff } from "@/lib/v3/chinese-lesson-source";
import { readChineseCoursesStaff } from "@/lib/v3/chinese-course-source";
import { readMarketingLeads, readMarketingOverview, readMarketingRecent } from "@/lib/v3/marketing-source";

/** Откуда цифры вкладки «Отчёты»: одна видимая строка под заголовком (каждый источник назван). */
const REPORT_SOURCE = "Данные Meta Ads и Instagram приходят из Windsor.ai. Расход для цены лида записывают вручную в «Обзоре».";

const CHINESE_META = "Курсы и бесплатный урок китайского: кто записался.";

/**
 * Свойства «Маркетинга» — только данные: чтения `readMarketingOverview` («Обзор» и «Каналы»), `readMarketingRecent` (сигнал
 * «расход есть, лидов нет») и `readMarketingLeads`; граница «только администратор» уже проверена страницей
 * (`requireMarketingAdmin`). Выдаёт на сервере request_id записи и отмены расхода.
 */
export async function marketingNextProps(input: Readonly<{
  actor: ActivePlatformActor;
  view: MarketingView;
  period: MarketingPeriod;
  filters: MarketingLeadFilters;
  reportRead: Promise<ReportLinkRead>;
}>): Promise<MarketingNextProps> {
  const { actor, view, period, filters } = input;
  const hrefPeriod = period.key === "custom" ? { key: period.key, from: period.from, to: period.to } : { key: period.key };
  const range = { from: period.from, to: period.to };
  const retryHref = marketingHref({ view, period: hrefPeriod, filters });
  // Чтения вида идут рядом со ссылкой на отчёт, а не после неё.
  const overviewReads = view === "overview"
    ? Promise.all([readMarketingOverview(actor, range), readMarketingRecent(actor, { from: shiftIsoDate(period.today, -(RECENT_DAYS_FOR_SIGNAL - 1)), to: period.today })])
    : null;
  const channelsRead = view === "channels" ? readMarketingOverview(actor, range) : null;
  const leadsRead = view === "leads" ? readMarketingLeads(actor, range, filters, null) : null;
  const report = await input.reportRead;
  const reportsTab = report.status === "available" && report.link.configured;
  const tabs = MARKETING_VIEWS.filter((tab) => tab.key !== "reports" || reportsTab).map((tab) => ({
    key: tab.key, label: tab.title, href: marketingHref({ view: tab.key, period: hrefPeriod, filters }),
  }));
  if (view === "chinese") {
    // Вкладка «Китайский»: курсы, урок и записавшиеся; периода у неё нет (как у «Отчётов»).
    const [read, courses] = await Promise.all([readChineseLessonStaff(actor), readChineseCoursesStaff(actor)]);
    return { view, meta: CHINESE_META, tabs, period: null, body: { kind: "chinese", read, courses, retryHref: marketingHref({ view: "chinese", period: hrefPeriod }) } };
  }
  if (view === "reports") {
    return { view, meta: REPORT_SOURCE, tabs, period: null, body: { kind: "reports", read: report, retryHref: marketingHref({ view: "reports", period: hrefPeriod }) } };
  }
  const choices = MARKETING_PERIODS.map((one) => ({
    key: one.key, title: one.title, active: one.key === period.key,
    href: marketingHref({ view, period: one.key === "custom" && period.key === "custom" ? hrefPeriod : { key: one.key }, filters }),
  }));
  const periodBar = {
    choices,
    range: period.key === "custom" ? { from: period.from, to: period.to, max: period.today } : null,
    // Без `view` GET-форма своих дат уводит с «Каналов» и «Лидов» на «Обзор».
    hidden: (view === "leads" ? { view, ...marketingLeadFilterParams(filters) } : view === "channels" ? { view } : {}) as Record<string, string>,
  };
  const meta = periodLabel({ key: "custom", from: period.from, to: period.to, today: period.today });
  const unknownHref = marketingHref({ view: "leads", period: hrefPeriod, filters: { ...NO_MARKETING_FILTERS, unknownOnly: true } });
  if (view === "channels") {
    return { view, meta, tabs, period: periodBar, body: { kind: "channels", read: await channelsRead!, retryHref, unknownHref } };
  }
  if (view === "leads") {
    const read = await leadsRead!;
    return {
      view, meta, tabs, period: periodBar,
      body: { kind: "leads", read, period: { key: period.key, from: period.from, to: period.to }, filters, retryHref, clearHref: marketingHref({ view: "leads", period: hrefPeriod }) },
    };
  }
  const [read, recent] = await overviewReads!;
  const spend: readonly SpendRow[] = read.status === "available" ? [...read.overview.spend.insidePeriod, ...read.overview.spend.partiallyOverlapping] : [];
  return {
    view, meta, tabs, period: periodBar,
    body: {
      kind: "overview", read, recent, range, rangeLabel: meta, retryHref, unknownHref,
      leadsHref: marketingHref({ view: "leads", period: hrefPeriod }),
      contractLeadsHref: marketingHref({ view: "leads", period: hrefPeriod, filters: { ...NO_MARKETING_FILTERS, hasContract: true } }),
      channelsHref: marketingHref({ view: "channels", period: hrefPeriod }),
      lastMonthHref: period.key === "last_month" ? null : marketingHref({ view: "overview", period: { key: "last_month" } }),
      addId: randomUUID(),
      quickId: randomUUID(),
      cancelIds: Object.fromEntries(spend.map((row) => [row.id, randomUUID()])),
    },
  };
}
