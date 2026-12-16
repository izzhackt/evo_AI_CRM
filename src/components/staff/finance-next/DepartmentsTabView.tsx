import { PageShell } from "@/components/kit";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import { dayInOrganizationTimezone } from "@/lib/platform-task-deadline";
import { readDepartmentReports } from "@/lib/v3/department-reports-source";
import { resolvePeriod } from "@/lib/v3/funnel-source";

import { DepartmentsNextLazy } from "./DepartmentsNextLazy";

/**
 * Вкладка «Отчёт поступления» страницы «Отчёты» (слово заказчика 16.12.2026; до того — «Отделы», решение владельца 08.12.2026).
 * Дела, задачи и документы считаются на сегодня. Продажи по менеджерам и звонки живут в «Отчёте продаж», здесь их нет.
 */
export async function DepartmentsTabView({ actor, tabs }: Readonly<{ actor: ActivePlatformActor; tabs: React.ReactNode }>) {
  const read = await readDepartmentReports(actor, resolvePeriod({ period: "month" }), dayInOrganizationTimezone(new Date()));
  return (
    <PageShell title="Отчёты" testId="v3-finance" tabs={tabs} look="soft">
      <DepartmentsNextLazy read={read} />
    </PageShell>
  );
}
