import "server-only";

import { parseDepartmentReports, type DepartmentReportsRead } from "../department-reports-contract.ts";
import { staffCanDepartmentsTab } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";

/**
 * «Отделы» (миграция 411): чтение только настоящему системному администратору; дешёвый отказ до обращения к базе (просмотр роли и
 * не-админ), настоящую проверку делает функция базы. Ответ другой формы — `unavailable`, а не пустые таблицы.
 */
export async function readDepartmentReports(
  actor: ActivePlatformActor,
  period: Readonly<{ from: string; to: string }>,
  today: string,
  /** Клиент базы под сессией сотрудника; тесты подставляют свой. */
  open: () => Promise<Awaited<ReturnType<typeof createSupabaseServerClient>>> = createSupabaseServerClient,
): Promise<DepartmentReportsRead> {
  if (!staffCanDepartmentsTab(actor)) return { status: "denied" };
  try {
    const { data, error } = await (await open()).schema("platform").rpc("department_reports_v1", {
      p_organization_id: actor.organizationId, p_from: period.from, p_to: period.to, p_today: today,
    });
    if (error) return error.code === "42501" ? { status: "denied" } : { status: "unavailable" };
    return { status: "available", reports: parseDepartmentReports(data, actor.organizationId, period) };
  } catch {
    return { status: "unavailable" };
  }
}
