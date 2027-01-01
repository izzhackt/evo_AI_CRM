"use client";

import { PlusIcon } from "lucide-react";
import Link from "next/link";
import { useCallback, useRef, useState } from "react";

import { EmptyState, HelpTip } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { hiddenExpenseHref, nextExpensePeriod, type ExpenseEntry, type ExpenseFilters, type ExpensesJournalRead } from "@/lib/finance-expenses-contract";

import { ExpenseAddDialog, type ExpensePrefill } from "./ExpenseAddDialog";
import { ExpenseCancelDialog } from "./ExpenseCancelDialog";
import { ExpenseCategoriesDialog } from "./ExpenseCategoriesDialog";
import { ExpenseExportButtons } from "./ExpenseExportButtons";
import { ExpenseFiltersBar } from "./ExpenseFiltersBar";
import { ExpensesTable } from "./ExpensesTable";
import { ExpenseTotals } from "./ExpenseTotals";

/** Те же данные; у расхода за несколько дней — следующий такой же период (после аренды за январь идёт февраль). */
function repeatOf(entry: ExpenseEntry): ExpensePrefill {
  const spread = entry.periodStart !== entry.paidOn || entry.periodEnd !== entry.paidOn;
  const next = spread ? nextExpensePeriod(entry.periodStart, entry.periodEnd) : null;
  return {
    categoryId: entry.categoryId, amountMinor: entry.amountMinor, currency: entry.currency, counterparty: entry.counterparty ?? "",
    description: entry.description ?? "", direction: entry.direction ?? "", campaign: entry.campaign ?? "",
    periodStart: next?.start ?? "", periodEnd: next?.end ?? "",
  };
}

/** «Расходы»: фильтры, итоги по валютам и категориям, список; запись — в окне, отмена — с причиной, без удаления. */
export function ExpensesNext({ read, filters, today }: Readonly<{ read: ExpensesJournalRead; filters: ExpenseFilters; today: string }>) {
  const [adding, setAdding] = useState<Readonly<{ prefill: ExpensePrefill | null }> | null>(null);
  const [cancelling, setCancelling] = useState<ExpenseEntry | null>(null);
  const [saved, setSaved] = useState<Readonly<{ view: string; href: string }> | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const repeatRow = useCallback((entry: ExpenseEntry, from: HTMLElement | null) => { returnFocus.current = from; setAdding({ prefill: repeatOf(entry) }); }, []);
  const cancelRow = useCallback((entry: ExpenseEntry, from: HTMLElement | null) => { returnFocus.current = from; setCancelling(entry); }, []);
  const view = [filters.from, filters.to, filters.category, filters.currency, filters.query].join("|");
  if (read.status === "denied") {
    return <div className="rounded-card border border-border bg-surface" data-testid="v3-expenses-denied">
      <EmptyState title="Нет доступа к расходам: нужно право «Расходы компании: вносить и отменять» или «Полный просмотр финансов»." /></div>;
  }
  if (read.status === "unavailable") {
    return <div role="alert" className="rounded-card border border-border bg-card" data-testid="v3-expenses-unavailable">
      <EmptyState tone="danger" title="Не удалось загрузить расходы. Проверьте подключение и повторите."
        action={<Button variant="outline" asChild><Link href="/finance?tab=expenses">Обновить</Link></Button>} /></div>;
  }
  const { journal } = read;
  return (
    <div className="grid min-w-0 gap-4" data-testid="v3-expenses">
      <ExpenseFiltersBar filters={filters} categories={journal.categories} today={today} />
      {filters.periodReset ? <p role="alert" className="t-body-compact text-danger">Такой период не показать («С» не позже «По», не больше года). Показан этот месяц.</p> : null}
      {saved && saved.view === view ? <p role="status" className="t-body-compact text-fg-2">Записано. Этот расход не виден в выбранном периоде и фильтрах — <Link className="underline" href={saved.href} onClick={() => setSaved(null)}>показать</Link>.</p> : null}
      <ExpenseTotals journal={journal} />
      <section className="grid min-w-0 gap-3" aria-labelledby="expenses-list-title">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="expenses-list-title" className="flex items-center gap-1.5 t-section">Записи
            <HelpTip label="Пояснение: расходы">Отменённые записи не входят в суммы. Расход за несколько дней делится по дням своего периода. В сомах — по курсу EVO в день внесения.</HelpTip>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <ExpenseExportButtons filters={filters} />
            {journal.canEditCategories ? <ExpenseCategoriesDialog categories={journal.categories} /> : null}
            {journal.canManage ? <Button type="button" onClick={(event) => { returnFocus.current = event.currentTarget; setAdding({ prefill: null }); }}><PlusIcon aria-hidden="true" />Добавить расход</Button> : null}
          </div>
        </div>
        {journal.entriesMatched > journal.entries.length
          ? <p className="t-meta text-fg-2">Показаны последние {journal.entries.length} из {journal.entriesMatched}: сузьте период или фильтры.</p> : null}
        <ExpensesTable key={view} entries={journal.entries} categories={journal.categories} canManage={journal.canManage}
          onRepeat={repeatRow} onCancel={cancelRow} />
      </section>
      <ExpenseAddDialog state={adding} onClose={() => setAdding(null)} categories={journal.categories} today={today} returnFocus={returnFocus}
        onSaved={(values) => { setAdding(null); const href = hiddenExpenseHref(filters, values); setSaved(href ? { view, href } : null); }} />
      <ExpenseCancelDialog entry={cancelling} onClose={() => setCancelling(null)} returnFocus={returnFocus} />
    </div>
  );
}
