import { PageShell } from "@/components/kit";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import { dayInOrganizationTimezone } from "@/lib/platform-task-deadline";
import { readDepartmentReports } from "@/lib/v3/department-reports-source";
import { salesDepartmentView } from "@/lib/v3/department-reports-view";
import { periodLabel, resolvePeriod } from "@/lib/v3/funnel-source";
import { readTelephonyReport } from "@/lib/v3/telephony-report-source";

import { DepartmentsNextLazy } from "./DepartmentsNextLazy";

/**
 * Вкладка «Отделы» страницы «Отчёты» (решение владельца 08.12.2026). Период один — текущий месяц: лиды и звонки считаются за него,
 * дела и задачи — на сегодня. Звонки читает уже готовый отчёт телефонии (его право и включатель решает база: выключено — колонки нет).
 */
export async function DepartmentsTabView({ actor, tabs }: Readonly<{ actor: ActivePlatformActor; tabs: React.ReactNode }>) {
  const period = resolvePeriod({ period: "month" });
  const [read, telephony] = await Promise.all([
    readDepartmentReports(actor, period, dayInOrganizationTimezone(new Date())),
    readTelephonyReport(actor, { from: period.from, to: period.to }),
  ]);
  return (
    <PageShell title="Отчёты" testId="v3-finance" tabs={tabs}>
      <DepartmentsNextLazy read={read} sales={read.status === "available" ? salesDepartmentView(read.reports.sales, telephony) : null} periodText={periodLabel(period)} />
    </PageShell>
  );
}
