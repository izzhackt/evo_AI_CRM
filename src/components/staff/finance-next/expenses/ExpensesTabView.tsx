import { PageShell } from "@/components/kit";
import { parseExpenseFilters } from "@/lib/finance-expenses-contract";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import { dayInOrganizationTimezone } from "@/lib/platform-task-deadline";
import { readExpensesJournal } from "@/lib/v3/finance-expenses-source";

import { ExpensesNextLazy } from "./ExpensesNextLazy";

/** Вкладка «Расходы» страницы «Отчёты»: журнал расходов компании за период из адреса (по умолчанию этот месяц). */
export async function ExpensesTabView({ actor, query, tabs }: Readonly<{
  actor: ActivePlatformActor; query: Readonly<Record<string, string | undefined>>; tabs: React.ReactNode;
}>) {
  const today = dayInOrganizationTimezone(new Date());
  const filters = parseExpenseFilters(query, today);
  const read = await readExpensesJournal(actor, filters);
  return (
    <PageShell title="Отчёты" testId="v3-finance" tabs={tabs} look="soft">
      <ExpensesNextLazy read={read} filters={filters} today={today} />
    </PageShell>
  );
}
