"use client";

import { EmptyState, PageShell } from "@/components/kit";
import { LookerReportNext } from "@/components/staff/reports-next/LookerReportNext";
import type { OnecResult } from "@/lib/integrations/onec";
import type { OnecStatus } from "@/lib/integrations/onec/model";
import type { ReportLinkRead } from "@/lib/report-link-contract";
import type { StudentDebtsRead } from "@/lib/student-debts-contract";
import type { FinanceDashboard as Dashboard } from "@/lib/v3/finance-dashboard";

import { FinanceDashboard } from "./FinanceDashboard";
import { OnecExportCard } from "./OnecExportCard";
import { StudentDebtsNext } from "./StudentDebtsNext";

/**
 * «Финансы» в новом виде: рамка страницы с вкладками и «Финансовый отчёт»: дашборд из CRM (31.12.2026), под ним «Долги студентов» (с 16.12.2026
 * отдельной вкладки у долгов нет) и отчёт финансиста в Looker Studio. «Отчёт продаж» рисует своя вкладка (`SalesTabView`) в той же рамке.
 * Право «Админы + бухгалтер» решает база: нет права на всю организацию — «Нет доступа» без окна и адреса отчёта. Откуда цифры Google — строка
 * над отчётом, видимая: он может не совпасть с CRM, и это нельзя прятать за «?».
 */
export function FinanceNextPage({ tabs, current, finance, dashboard, debts, onec, isAdmin, source, adminNote }: Readonly<{
  /** Ряд вкладок (сервер собирает его по правам); пустой — нет ни одной вкладки, «Нет доступа». */
  tabs: React.ReactNode;
  current: "finance" | null;
  finance: ReportLinkRead | null;
  /** Цифры CRM; null — не эта вкладка или права нет ни на одно чтение. */
  dashboard: Dashboard | null;
  debts: StudentDebtsRead | null;
  /** «Выгружено до» для 1С; null — нет права. */
  onec: OnecResult<OnecStatus> | null;
  isAdmin: boolean;
  source: string;
  adminNote: string | null;
}>) {
  return (
    <PageShell title="Отчёты" testId="v3-finance" tabs={tabs} look="soft">
      {current === "finance" && finance && finance.status !== "denied" ? (
        <div className="grid min-w-0 gap-8">
          {dashboard ? <FinanceDashboard dashboard={dashboard} /> : null}
          {onec ? <OnecExportCard read={onec} /> : null}
          {debts ? (
            <section className="grid min-w-0 gap-4" aria-labelledby="finance-debts-title" id="debts">
              <h2 id="finance-debts-title" className="t-section">Долги студентов</h2>
              <StudentDebtsNext read={debts} rateShown={Boolean(dashboard?.rateLine)} />
            </section>
          ) : null}
          <div className="grid min-w-0 gap-2">
            <p className="t-meta text-fg-2">{source}</p>
            <LookerReportNext reportKey="finance" read={finance} canManage={isAdmin} retryHref="/finance?tab=finance" adminNote={adminNote ?? undefined} />
          </div>
        </div>
      ) : (
        <div className="rounded-card border border-border bg-surface" data-testid="v3-finance-denied">
          <EmptyState title="Нет доступа к странице «Отчёты»: нужно право на «Отчёт продаж» или «Полный просмотр финансов» на всю организацию." />
        </div>
      )}
    </PageShell>
  );
}
