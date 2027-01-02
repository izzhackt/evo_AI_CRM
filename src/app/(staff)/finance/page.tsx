import { FinanceNextLazy } from "@/components/staff/finance-next/FinanceNextLazy";
import { FINANCE_TAB_ALIAS, FinanceTabs, type FinanceTabKey } from "@/components/staff/finance-next/FinanceTabs";
import { DepartmentsTabView } from "@/components/staff/finance-next/DepartmentsTabView";
import { ExpensesTabView } from "@/components/staff/finance-next/expenses/ExpensesTabView";
import { OverviewTabView } from "@/components/staff/reports-overview/OverviewTabView";
import { SalesTabView } from "@/components/staff/sales-next/SalesTabView";
import { staffCanDepartmentsTab, staffCanExpensesTab, staffCanFinanceTabHint, staffCanSalesTab, staffHasPermission } from "@/lib/platform-access";
import { dayInOrganizationTimezone } from "@/lib/platform-task-deadline";
import { requireV3PageActor } from "@/lib/platform-guards";
import type { ReportLinkRead } from "@/lib/report-link-contract";
import { financeDashboard } from "@/lib/v3/finance-dashboard";
import { readFinanceSchedule } from "@/lib/v3/finance-dashboard-source";
import { readMonthReceived } from "@/lib/v3/month-received-source";
import { readOnecStatus } from "@/lib/v3/onec-export-source";
import { readReportLink } from "@/lib/v3/report-links-source";
import { readStudentDebts } from "@/lib/v3/student-debts-source";

export const dynamic = "force-dynamic";
export const metadata = { title: "Отчёты" };

/**
 * «Отчёты» (решения владельца 26.10.2026, 06.11.2026 и заказчика 16.12.2026): одна страница с вкладками «Отчёт продаж», «Отчёт
 * поступления» и «Финансовый отчёт»: дашборд из CRM (31.12.2026), «Долги студентов» (миграция 332) и Looker Studio из Google
 * Таблицы финансиста (миграция 323). Вкладки считает сервер по правам:
 *  - «Финансовый отчёт» и «Долги студентов» — только администратору и держателю «Полного просмотра финансов» на ВСЮ организацию; это
 *    проверяет база (`readReportLink`, `student_debts_v2`). Держатель права только на «свои» дела, направление, отдел или запись
 *    финансовых вкладок не получает;
 *  - «Отчёт продаж» видят и продажники (все записи — по области права `sales.register.read` в базе), администратор и бухгалтер.
 * Нет вкладки — нет и ссылки на неё: продажник не видит ни вкладки, ни адреса финансов, а `?tab=finance` у него открывает первую
 * доступную вкладку. Первая вкладка — вкладка по умолчанию. Просмотр роли и остальные уходят на «Нет доступа» (`requireV3PageActor`).
 * Прежний адрес `/main?view=sales` ведёт сюда переходом (`/finance?tab=sales`).
 */
export default async function FinancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requireV3PageActor("/finance");
  const query = await searchParams;
  // Вкладки «Чеки на проверке» и «Порталы и приложение» убраны по слову владельца 15.12.2026: чек студента решают в карточке студента
  // («Договор и оплата»), регистрации — в «Заявках», доля заходов на портал — карточка «Главного».
  const finance: ReportLinkRead = staffCanFinanceTabHint(actor) ? await readReportLink(actor, "finance") : { status: "denied" };
  const keys: FinanceTabKey[] = [
    // «Главное» (выбор владельца 14.12.2026, направление «Мягкие карточки»): сводка из чтений, открытых только настоящему админу.
    ...(staffCanDepartmentsTab(actor) ? ["overview" as const] : []),
    // Три отчёта (слово заказчика 16.12.2026): продаж, поступления (кураторы прежних «Отделов»), финансовый (с долгами студентов).
    ...(staffCanSalesTab(actor) ? ["sales" as const] : []),
    ...(staffCanDepartmentsTab(actor) ? ["admissions" as const] : []),
    ...(finance.status !== "denied" ? ["finance" as const] : []),
    // Журнал расходов: тем, кто смотрит финансы всей организации, и тем, кому дали вносить расходы.
    ...(staffCanExpensesTab(actor) && (finance.status !== "denied" || staffHasPermission(actor, "finance.expenses.manage")) ? ["expenses" as const] : []),
  ];
  const raw = typeof query.tab === "string" ? query.tab : null;
  const requested = raw ? FINANCE_TAB_ALIAS[raw] ?? raw : null;
  const current = keys.find((key) => key === requested) ?? keys[0] ?? null;
  const tabs = current ? <FinanceTabs tabs={keys} current={current} /> : null;
  if (current === "sales") return <SalesTabView actor={actor} query={query} tabs={tabs} />;
  if (current === "admissions") return <DepartmentsTabView actor={actor} tabs={tabs} />;
  if (current === "overview") return <OverviewTabView actor={actor} tabs={tabs} />;
  if (current === "expenses") return <ExpensesTabView actor={actor} query={query} tabs={tabs} />;
  const isAdmin = actor.systemRole === "admin";
  const source = "Цифры — из Google Таблицы финансиста, а не из CRM. Они могут не совпадать с «Отчётом продаж» и вкладкой «Деньги».";
  const adminNote = "Отчёт открывает Google, а не CRM. Снятие роли в CRM не закрывает отчёт: когда человек уходит, уберите его в «Поделиться» отчёта и таблицы.";
  // Дашборд (31.12.2026): долги, «Получено за месяц» и график читаются вместе; без права на все три его нет.
  const today = dayInOrganizationTimezone(new Date());
  const reads = current === "finance"
    ? await Promise.all([readStudentDebts(actor), readMonthReceived(actor, Number(today.slice(0, 4)), Number(today.slice(5, 7))), readFinanceSchedule(actor),
      readOnecStatus(actor)])
    : null;
  const [debts, received, schedule, onec] = reads ?? [null, null, null, null];
  const dashboard = debts && received && schedule && [debts, received, schedule].some((read) => read.status !== "denied")
    ? financeDashboard({ today, debts, received, schedule }) : null;
  // «Новый вид» (единственный вид, #1327): отчёт в карточке набора; право на чтение решает база, «Нет доступа» рисует сам экран.
  return (
    <FinanceNextLazy tabs={tabs} current={current === "finance" ? current : null} finance={current === "finance" ? finance : null}
      dashboard={dashboard} debts={debts} onec={onec && onec.status !== "denied" ? onec : null} isAdmin={isAdmin} source={source} adminNote={isAdmin ? adminNote : null} />
  );
}
