import Link from "next/link";

import { EmptyState, PageShell, WidgetCard } from "@/components/kit";
import { Button } from "@/components/ui/button";

import { SalesExcelSummary, type SalesSummaryActions } from "./SalesExcelSummary";
import { SalesPlanCard } from "./SalesPlanCard";
import { SalesRecordsTable, type SalesSheetContent } from "./SalesRecordsTable";
import type { SalesRowData, SalesSavedData, SalesSheetSummaryData } from "./sales-next-types";

type Link_ = Readonly<{ href: string; label: string }>;

export type SalesReportNextProps = Readonly<{
  period: React.ReactNode;
  addHref: string | null;
  alerts: readonly Readonly<{ role: "alert" | "status"; text: string }>[];
  /** Сводка периода; null — архив или чтение не удалось. */
  summary: SalesSheetSummaryData | null;
  /** План, курс EVO и перенос данных в сводке (у тех, кому можно). */
  summaryActions: SalesSummaryActions | null;
  saved: SalesSavedData | null;
  failure: Readonly<{ text: string; link: Link_ }> | null;
  archive: string | null;
  toolbar: React.ReactNode;
  variantNote: boolean;
  slice: Readonly<{ text: string; link: Link_ }> | null;
  table: Readonly<{
    rows: readonly SalesRowData[]; openKey: string | null; sheet: SalesSheetContent | null; listHref: string; showRest: boolean; showAction: boolean; count: number;
    empty: Readonly<{ title: string; description: string; action: Link_ | null }>;
  }> | null;
  pagination: Readonly<{ prevHref: string | null; nextHref: string | null; range: string }> | null;
  plan: Readonly<{ target: number | null; read: boolean; form: React.ReactNode | null; importHref: string | null; unavailable: boolean }> | null;
  dynamics: React.ReactNode;
  /** Ряд вкладок «Финансов»: отчёт живёт вкладкой страницы, и её заголовок — «Финансы». */
  tabs?: React.ReactNode;
}>;

/**
 * «Отчёт продаж» целиком (27.12.2026, «как в таблице Excel»): рамка страницы во всю ширину (период и «Добавить продажу»), сводка (план и
 * факт по менеджерам, поступления по валютам, курсы, план и курс EVO, предупреждения о данных), таблица записей столбцами таблицы отдела
 * с панелью, «Динамика по дням» и «Звонки». Все числа — по дате продажи и из одних записей. Показывается через `SalesReportNextLazy`.
 */
export function SalesReportNextPage({ period, addHref, alerts, summary, summaryActions, saved, failure, archive, toolbar, variantNote, slice, table, pagination, plan, dynamics, tabs }: SalesReportNextProps) {
  return (
    <PageShell
      title={tabs ? "Отчёты" : "Отчёт продаж"}
      testId="v3-sales-report"
      tabs={tabs}
      look={tabs ? "soft" : undefined}
      width="full"
      actions={<>{period}{addHref ? <Button asChild><Link href={addHref}>Добавить продажу</Link></Button> : null}</>}
    >
      {alerts.map((alert) => <p key={alert.text} role={alert.role} className="t-body-compact text-fg-2">{alert.text}</p>)}
      {summary ? <SalesExcelSummary data={summary} actions={summaryActions} /> : null}
      {saved ? (
        <WidgetCard title="Продажа добавлена" id="saved-sale" actions={saved.open ? <Button variant="outline" asChild><Link href={saved.open.href}>{saved.open.label}</Link></Button> : undefined}>
          {saved.caseCreated ? <p className="t-body-compact text-fg-2">Дело студента создано и передано куратору.</p> : null}
          <p className="t-body-compact text-fg"><span className="break-words font-medium">{saved.name}</span><span className="text-fg-2"> · {saved.facts}</span></p>
        </WidgetCard>
      ) : null}
      {failure ? (
        <div role="alert" className="rounded-card border border-border bg-card">
          <EmptyState tone="danger" title={failure.text} action={<Button variant="outline" asChild><Link href={failure.link.href}>{failure.link.label}</Link></Button>} />
        </div>
      ) : null}
      {archive ? <p className="t-body-compact text-fg-2" data-testid="sales-archive-note">{archive}</p> : null}
      {variantNote ? <p className="t-meta text-fg-2" data-testid="sales-variant-note">Фильтр направления точный: показаны записи с выбранным написанием. Другие написания — в том же меню; сведение к списку направлений — отдельный шаг.</p> : null}
      {slice ? (
        <p role="status" className="flex flex-wrap items-center gap-x-3 t-body-compact text-fg-2" data-sale-slice={slice.text}>
          <span>{slice.text}</span>
          <Link href={slice.link.href} className="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-fg">{slice.link.label}</Link>
        </p>
      ) : null}
      {table ? (
        <SalesRecordsTable rows={table.rows} openKey={table.openKey} sheet={table.sheet} listHref={table.listHref} showRest={table.showRest} showAction={table.showAction} count={table.count}
          toolbar={toolbar}
          empty={<EmptyState title={table.empty.title} description={table.empty.description} action={table.empty.action ? <Button variant="outline" asChild><Link href={table.empty.action.href}>{table.empty.action.label}</Link></Button> : undefined} />} />
      ) : null}
      {pagination ? (
        <nav aria-label="Страницы отчёта" className="flex flex-wrap items-center justify-between gap-3">
          {pagination.prevHref ? <Button variant="outline" asChild><Link href={pagination.prevHref}>Назад</Link></Button> : <span />}
          <span className="t-meta text-fg-3">{pagination.range}</span>
          {pagination.nextHref ? <Button variant="outline" asChild><Link href={pagination.nextHref}>Далее</Link></Button> : <span />}
        </nav>
      ) : null}
      {dynamics ? <div className="min-w-0">{dynamics}</div> : null}
      {/* План стоит в сводке над таблицей; отдельной карточкой — только когда сводки нет (архив или чтение не удалось). */}
      {plan && !summary ? <SalesPlanCard {...plan} /> : null}
    </PageShell>
  );
}

/** Рамка вложенных страниц отчёта («Перенос данных», «Менеджеры в отчёте», отчёт роли без записей): возврат к отчёту и прежнее содержимое. */
export function SalesFrameNextPage({ title, back, help, tabs, children }: Readonly<{ title: string; back: Link_ | null; help?: React.ReactNode; tabs?: React.ReactNode; children: React.ReactNode }>) {
  return (
    <PageShell
      title={title}
      testId="v3-sales-frame"
      help={help}
      tabs={tabs}
      look={tabs ? "soft" : undefined}
      actions={back ? <Button variant="outline" asChild><Link href={back.href}>{back.label}</Link></Button> : undefined}
    >
      {children}
    </PageShell>
  );
}
