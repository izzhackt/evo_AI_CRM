import "server-only";

import type { ActivePlatformActor } from "../platform-auth.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";

/** Что сказать человеку после команды журнала расходов. */
export type ExpenseCommandStatus = "saved" | "invalid" | "denied" | "conflict" | "category" | "already" | "exists" | "unavailable";

function statusOf(error: Readonly<{ code?: string; message?: string }>): ExpenseCommandStatus {
  // 25006 — «Смотреть как»: транзакция только для чтения.
  if (error.code === "42501" || error.code === "25006") return "denied";
  if (error.message === "company_expense_already_cancelled") return "already";
  if (error.message === "company_expense_category_exists") return "exists";
  if (error.message === "company_expense_category_unavailable") return "category";
  if (error.message === "company_expense_request_conflict") return "conflict";
  return error.code === "22023" ? "invalid" : "unavailable";
}

/** Все записи — функциями базы от имени сотрудника; права и проверки там же. */
export async function runExpenseCommand(actor: ActivePlatformActor, name: string, args: Record<string, unknown>): Promise<ExpenseCommandStatus> {
  try {
    const { error } = await (await createSupabaseServerClient()).schema("platform")
      .rpc(name, { p_organization_id: actor.organizationId, ...args });
    return error ? statusOf(error) : "saved";
  } catch {
    return "unavailable";
  }
}
