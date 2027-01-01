import "server-only";

import { parseFinanceSchedule, type FinanceScheduleRead } from "../finance-dashboard-contract.ts";
import { staffCanFinanceTabHint } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";

/**
 * График платежей для дашборда «Финансового отчёта» (`platform.finance_schedule_v1`): закрыто как «Долги студентов» — системный Admin или держатель
 * `finance.read.full` на ВСЮ организацию; решает функция базы, здесь — дешёвый отказ до обращения к ней и строгий разбор ответа.
 * День «сегодня» считает база по Бишкеку.
 */
export async function readFinanceSchedule(actor: ActivePlatformActor): Promise<FinanceScheduleRead> {
  if (!staffCanFinanceTabHint(actor)) return { status: "denied" };
  try {
    const { data, error } = await (await createSupabaseServerClient()).schema("platform")
      .rpc("finance_schedule_v1", { p_organization_id: actor.organizationId });
    if (error) return error.code === "42501" ? { status: "denied" } : { status: "unavailable" };
    return { status: "available", schedule: parseFinanceSchedule(data, actor.organizationId) };
  } catch {
    return { status: "unavailable" };
  }
}
