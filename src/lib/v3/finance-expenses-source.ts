import "server-only";

import { parseExpensesJournal, type ExpenseFilters, type ExpensesJournalRead } from "../finance-expenses-contract.ts";
import { staffCanExpensesTab } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";

/**
 * Журнал расходов (`platform.company_expenses_journal_v1`): кто читает, решает база (Admin, «Расходы: вносить и отменять»,
 * «Полный просмотр финансов» на всю организацию); здесь — дешёвый отказ по подсказке роли и разбор ответа.
 */
export async function readExpensesJournal(actor: ActivePlatformActor, filters: ExpenseFilters, limit = 500): Promise<ExpensesJournalRead> {
  if (!staffCanExpensesTab(actor)) return { status: "denied" };
  try {
    const { data, error } = await (await createSupabaseServerClient()).schema("platform").rpc("company_expenses_journal_v1", {
      p_organization_id: actor.organizationId, p_from: filters.from, p_to: filters.to, p_category_id: filters.category,
      p_currency: filters.currency, p_counterparty: filters.query, p_limit: limit,
    });
    if (error) return error.code === "42501" ? { status: "denied" } : { status: "unavailable" };
    return { status: "ok", journal: parseExpensesJournal(data, actor.organizationId) };
  } catch {
    return { status: "unavailable" };
  }
}
