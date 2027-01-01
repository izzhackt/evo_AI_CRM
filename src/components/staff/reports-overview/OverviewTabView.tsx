import { PageShell } from "@/components/kit";
import { salesHeadlinePeriod } from "@/components/staff/SalesPeriodHeadline";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import { dayInOrganizationTimezone } from "@/lib/platform-task-deadline";
import { readDepartmentReports } from "@/lib/v3/department-reports-source";
import { readFinanceSchedule } from "@/lib/v3/finance-dashboard-source";
import { readMonthReceived } from "@/lib/v3/month-received-source";
import { readPortalUsage } from "@/lib/v3/portal-usage-source";
import { reportsOverview } from "@/lib/v3/reports-overview";
import { readSalesCount } from "@/lib/v3/sales-numbers-source";
import { readSalesRegisterManagement } from "@/lib/v3/sales-register-source";
import { readStudentDebts } from "@/lib/v3/student-debts-source";

import { ReportsOverviewView } from "./ReportsOverviewView";

/**
 * Вкладка «Главное» (только настоящий админ): готовые чтения базы идут вместе, страница ничего не придумывает. Месяц — текущий
 * по поясу организации; дела, долги и порталы — на сегодня.
 */
export async function OverviewTabView({ actor, tabs }: Readonly<{
  actor: ActivePlatformActor; tabs: React.ReactNode;
}>) {
  const today = dayInOrganizationTimezone(new Date());
  const [year, month] = today.split("-").map(Number);
  const period = salesHeadlinePeriod(year, month);
  const [sales, management, payments, departments, debts, portal, schedule] = await Promise.all([
    readSalesCount(actor, period),
    readSalesRegisterManagement(actor, period.from),
    readMonthReceived(actor, year, month),
    readDepartmentReports(actor, period, today),
    readStudentDebts(actor),
    readPortalUsage(actor),
    readFinanceSchedule(actor),
  ]);
  const overview = reportsOverview({
    today, sales, payments, departments, debts, portal, schedule,
    target: management.status === "ready" ? management.data.target?.targetCount ?? null : "unavailable",
  });
  return (
    <PageShell title="Отчёты" testId="v3-finance" tabs={tabs} look="soft">
      <ReportsOverviewView overview={overview} />
    </PageShell>
  );
}
