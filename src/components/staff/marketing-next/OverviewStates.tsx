import Link from "next/link";

import { EmptyState } from "@/components/kit";
import { Button } from "@/components/ui/button";

/** Сбой чтения или отказ: слова и «Повторить», а не нули. */
export function OverviewProblem({ status, retryHref }: Readonly<{ status: "denied" | "unavailable"; retryHref: string }>) {
  return (
    <div role="alert" className="rounded-card border border-border bg-surface">
      <EmptyState
        tone={status === "denied" ? "neutral" : "danger"}
        title={status === "denied" ? "Раздел доступен только администратору." : "Не удалось загрузить обзор маркетинга."}
        action={status === "denied" ? undefined : <Button variant="outline" asChild><a href={retryHref}>Повторить</a></Button>}
      />
    </div>
  );
}

/** Пустой период: без таблиц нулей; переход в прошлый месяц и, если нужно, своя кнопка (расход за пустой период). */
export function EmptyPeriod({ lastMonthHref, extra }: Readonly<{ lastMonthHref?: string | null; extra?: React.ReactNode }>) {
  const lastMonth = lastMonthHref ? <Button variant="outline" asChild><Link href={lastMonthHref}>Прошлый месяц</Link></Button> : null;
  return (
    <div className="rounded-card border border-border bg-surface" data-testid="marketing-empty">
      <EmptyState
        title="За этот период нет ни лидов, ни договоров."
        action={lastMonth || extra ? <div className="flex flex-wrap justify-center gap-2">{lastMonth}{extra}</div> : undefined}
      />
    </div>
  );
}
