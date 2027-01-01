import { EmptyState, StatTile } from "@/components/kit";
import type { ExpensesJournal } from "@/lib/finance-expenses-contract";
import { formatMinor } from "@/lib/marketing-view";

/** Итоги действующих расходов: валюты не складываются; «в сомах» — только то, у чего был курс. */
export function ExpenseTotals({ journal }: Readonly<{ journal: ExpensesJournal }>) {
  if (journal.entriesCounted === 0) {
    return <div className="rounded-card border border-border bg-surface"><EmptyState title="За этот период расходов нет." /></div>;
  }
  const money = (minor: number, currency: string) => formatMinor(String(minor), currency);
  const withoutRate = journal.currenciesWithoutRate.join(", ");
  const groups = [...new Map(journal.byCategory.map((row) => [row.categoryId, row.label]))];
  return (
    <div className="grid min-w-0 gap-4 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] @4xl:items-start">
      <ul className="grid min-w-0 gap-3 @2xl:grid-cols-2 @6xl:grid-cols-3" aria-label="Итоги расходов">
        {journal.totals.map((total) => <li key={total.currency}>
          <StatTile label={`Расходы, ${total.currency}`} value={money(total.amountMinor, total.currency)} /></li>)}
        <li><StatTile label="В сомах по курсу EVO" value={money(journal.totalKgsMinor, "KGS")}
          hint={withoutRate ? `без курса: ${withoutRate}` : undefined} /></li>
      </ul>
      <section className="v3-soft-card min-w-0 p-4" aria-labelledby="expenses-categories-title">
        <h2 id="expenses-categories-title" className="t-section">По категориям</h2>
        <ul className="mt-2 grid grid-cols-1 gap-1.5">
          {groups.map(([id, label]) => <li key={id} className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 t-body-compact text-fg-2">{label}</span>
            <span className="shrink-0 text-right t-body-compact tabular-nums">
              {journal.byCategory.filter((row) => row.categoryId === id).map((row) => money(row.amountMinor, row.currency)).join(" · ")}
            </span>
          </li>)}
        </ul>
      </section>
    </div>
  );
}
