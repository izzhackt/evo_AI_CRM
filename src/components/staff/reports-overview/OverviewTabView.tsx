import { PageShell } from "@/components/kit";
import { salesHeadlinePeriod } from "@/components/staff/SalesPeriodHeadline";
import type { MonthlyPaymentSummaryRead } from "@/lib/platform-finance-entry-contract";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import { dayInOrganizationTimezone } from "@/lib/platform-task-deadline";
import { readDepartmentReports } from "@/lib/v3/department-reports-source";
import { readMonthlyPaymentSummary } from "@/lib/v3/finance-entry-source";
import { readPortalUsage } from "@/lib/v3/portal-usage-source";
import { reportsOverview } from "@/lib/v3/reports-overview";
import { readSalesCount } from "@/lib/v3/sales-numbers-source";
import { readSalesRegisterManagement } from "@/lib/v3/sales-register-source";
import { readStudentDebts } from "@/lib/v3/student-debts-source";

import { ReportsOverviewView } from "./ReportsOverviewView";

/**
 * Вкладка «Главное» (только настоящий админ): шесть готовых чтений базы идут вместе, страница ничего не придумывает. Месяц — текущий
 * по поясу организации; дела, долги и кабинеты — на сегодня. Очередь чеков страница уже прочитала для счётчика вкладки — её число
 * приходит сюда, второго чтения нет.
 */
export async function OverviewTabView({ actor, tabs, receiptsPending }: Readonly<{
  actor: ActivePlatformActor; tabs: React.ReactNode; receiptsPending: number | null;
}>) {
  const today = dayInOrganizationTimezone(new Date());
  const [year, month] = today.split("-").map(Number);
  const period = salesHeadlinePeriod(year, month);
  const [sales, management, payments, departments, debts, portal] = await Promise.all([
    readSalesCount(actor, period),
    readSalesRegisterManagement(actor, period.from),
    readMonthlyPaymentSummary(actor, year, month).catch((): "unavailable" => "unavailable") as Promise<MonthlyPaymentSummaryRead | "unavailable">,
    readDepartmentReports(actor, period, today),
    readStudentDebts(actor),
    readPortalUsage(actor),
  ]);
  const overview = reportsOverview({
    today, sales, payments, departments, debts, receiptsPending, portal,
    target: management.status === "ready" ? management.data.target?.targetCount ?? null : "unavailable",
  });
  return (
    <PageShell title="Отчёты" testId="v3-finance" tabs={tabs}>
      <ReportsOverviewView overview={overview} />
    </PageShell>
  );
}
