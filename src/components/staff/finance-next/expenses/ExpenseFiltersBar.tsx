import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { EXPENSE_CURRENCIES, expenseMonth, type ExpenseCategory, type ExpenseFilters } from "@/lib/finance-expenses-contract";

/** Другой месяц с теми же категорией, валютой и «Кому». */
const monthHref = (today: string, offset: number, filters: ExpenseFilters) => {
  const { from, to } = expenseMonth(today, offset);
  const params = new URLSearchParams({ tab: "expenses", from, to });
  if (filters.category) params.set("category", filters.category);
  if (filters.currency) params.set("currency", filters.currency);
  if (filters.query) params.set("q", filters.query);
  return `/finance?${params}`;
};

/** Период и фильтры — обычная GET-форма: адрес можно переслать, «Назад» работает. */
export function ExpenseFiltersBar({ filters, categories, today }: Readonly<{
  filters: ExpenseFilters; categories: readonly ExpenseCategory[]; today: string;
}>) {
  const key = [filters.from, filters.to, filters.category, filters.currency, filters.query].join("|");
  return (
    <form key={key} method="get" action="/finance" className="v3-soft-card flex min-w-0 flex-wrap items-end gap-x-2 gap-y-3 p-4" aria-label="Фильтры расходов">
      <input type="hidden" name="tab" value="expenses" />
      <div className="grid gap-1"><Label htmlFor="expense-from">С</Label>
        <Input id="expense-from" type="date" name="from" required min="2000-01-01" max="2100-12-31" defaultValue={filters.from} className="w-36" /></div>
      <div className="grid gap-1"><Label htmlFor="expense-to">По</Label>
        <Input id="expense-to" type="date" name="to" required min="2000-01-01" max="2100-12-31" defaultValue={filters.to} className="w-36" /></div>
      <div className="grid gap-1"><Label htmlFor="expense-category">Категория</Label>
        <NativeSelect id="expense-category" name="category" defaultValue={filters.category ?? ""} className="w-64">
          <option value="">Все</option>
          {categories.map((category) => <option key={category.id} value={category.id}>{category.label}{category.archived ? " (в архиве)" : ""}</option>)}
        </NativeSelect></div>
      <div className="grid gap-1"><Label htmlFor="expense-currency">Валюта</Label>
        <NativeSelect id="expense-currency" name="currency" defaultValue={filters.currency ?? ""} className="w-24">
          <option value="">Все</option>
          {EXPENSE_CURRENCIES.map((code) => <option key={code} value={code}>{code}</option>)}
        </NativeSelect></div>
      <div className="grid gap-1"><Label htmlFor="expense-query">Кому</Label>
        <Input id="expense-query" name="q" maxLength={200} defaultValue={filters.query ?? ""} className="w-40" /></div>
      <Button type="submit" variant="outline">Показать</Button>
      <div className="ml-auto flex items-center gap-1">
        <Button variant="ghost" asChild><Link href={monthHref(today, 0, filters)}>Этот месяц</Link></Button>
        <Button variant="ghost" asChild><Link href={monthHref(today, -1, filters)}>Прошлый</Link></Button>
      </div>
    </form>
  );
}
