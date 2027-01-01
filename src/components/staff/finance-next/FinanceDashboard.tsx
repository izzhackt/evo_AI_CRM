"use client";

import type { FinanceDashboard as Dashboard } from "@/lib/v3/finance-dashboard";

import { FinanceDirections } from "./FinanceDirections";
import { FinanceTalkList } from "./FinanceTalkList";
import { FinanceTiles } from "./FinanceTiles";

/** Дашборд «Финансового отчёта»: цифры, с кем говорить сегодня и направления. Всё посчитано до него (`financeDashboard`). */
export function FinanceDashboard({ dashboard }: Readonly<{ dashboard: Dashboard }>) {
  return (
    <div className="@container grid min-w-0 gap-8" data-testid="v3-finance-dashboard">
      <div className="grid min-w-0 gap-3">
        <FinanceTiles dashboard={dashboard} />
        {dashboard.rateLine ? <p className="t-meta text-fg-2" data-testid="finance-rate">{dashboard.rateLine}</p> : null}
      </div>
      <FinanceTalkList talk={dashboard.talk} />
      <FinanceDirections rows={dashboard.directions} month={dashboard.month} partial={dashboard.directionsPartial} />
    </div>
  );
}
