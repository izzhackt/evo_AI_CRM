import "server-only";

import { isStaffPreview } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import { parsePortalUsage, type PortalUsageRead } from "../portal-usage-contract.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";

/**
 * Заходы на портал для «Главного» (миграция 410): читает только настоящий системный Admin. Здесь стоит дешёвый отказ до обращения к базе
 * (не Admin или просмотр роли), а решает функция базы `portal_usage_report_v1` (42501 для всех остальных) и строгий разбор ответа.
 * Таблицы страница напрямую не читает и сервисного ключа не использует.
 */
export const staffCanPortalUsageTab = (actor: ActivePlatformActor): boolean => actor.systemRole === "admin" && !isStaffPreview(actor);

export async function readPortalUsage(actor: ActivePlatformActor): Promise<PortalUsageRead> {
  if (!staffCanPortalUsageTab(actor)) return { status: "denied" };
  try {
    const { data, error } = await (await createSupabaseServerClient())
      .schema("platform").rpc("portal_usage_report_v1", { p_organization_id: actor.organizationId });
    if (error) return error.code === "42501" ? { status: "denied" } : { status: "unavailable" };
    return { status: "available", usage: parsePortalUsage(data, actor.organizationId) };
  } catch {
    return { status: "unavailable" };
  }
}
