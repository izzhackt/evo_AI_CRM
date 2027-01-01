import { QueueViewTabs } from "@/components/staff/queue/QueueViewTabs";

/**
 * Три отчёта (слово заказчика 16.12.2026): продаж, поступления, финансовый; у системного Admin первым ещё «Главное».
 * «Долги студентов» живут внутри «Финансового отчёта», кураторы бывших «Отделов» — в «Отчёте поступления».
 */
export type FinanceTabKey = "overview" | "sales" | "admissions" | "finance" | "expenses";
export const FINANCE_TAB_LABEL: Readonly<Record<FinanceTabKey, string>> = {
  overview: "Главное",
  sales: "Отчёт продаж",
  admissions: "Отчёт поступления",
  finance: "Финансовый отчёт",
  expenses: "Расходы",
};
/** Прежние адреса вкладок, убранных 16.12.2026: старая ссылка открывает отчёт, куда переехало содержимое. */
export const FINANCE_TAB_ALIAS: Readonly<Record<string, FinanceTabKey>> = { debts: "finance", departments: "admissions" };
export const financeTabHref = (key: FinanceTabKey): string => `/finance?tab=${key}`;

/**
 * Ряд вкладок страницы «Финансы»: настоящие ссылки `/finance?tab=…` с `aria-current` (их можно переслать, «Назад» работает). Вкладку,
 * которой у человека нет, не передают: у продажника ряд — одна вкладка «Отчёт продаж», ссылки на финансовые вкладки в странице нет.
 */
export function FinanceTabs({ tabs, current }: Readonly<{ tabs: readonly FinanceTabKey[]; current: FinanceTabKey }>) {
  return (
    <QueueViewTabs
      label="Разделы «Отчётов»"
      tabs={tabs.map((key) => ({ key, label: FINANCE_TAB_LABEL[key], href: financeTabHref(key), count: null, current: key === current }))}
    />
  );
}
