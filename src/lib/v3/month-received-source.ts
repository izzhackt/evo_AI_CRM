import "server-only";

import { parseMonthReceived, type MonthReceivedRead } from "../month-received-contract.ts";
import { staffCanFinanceTabHint } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";

/**
 * «Получено за месяц» (миграция 445): закрыто как «Долги студентов» — системный Admin или держатель `finance.read.full` на ВСЮ
 * организацию; решает функция базы, здесь — дешёвый отказ до обращения к ней (подсказка роли) и строгий разбор ответа.
 */
export async function readMonthReceived(actor: ActivePlatformActor, year: number, month: number): Promise<MonthReceivedRead> {
  if (!staffCanFinanceTabHint(actor)) return { status: "denied" };
  try {
    const { data, error } = await (await createSupabaseServerClient()).schema("platform")
      .rpc("reports_month_received_v1", { p_organization_id: actor.organizationId, p_year: year, p_month: month });
    if (error) return error.code === "42501" ? { status: "denied" } : { status: "unavailable" };
    return { status: "available", received: parseMonthReceived(data, actor.organizationId, year, month) };
  } catch {
    return { status: "unavailable" };
  }
}
