import { SectionTabs } from "@/components/kit/SectionTabs";
import type { TodayBand } from "@/lib/v3/today-queue";
import { todayHref, type TodayTabRow } from "@/lib/v3/today-view";

import { openTodayView } from "./useTodayAddress";

/** Чей день: отделы, а под открытым отделом — его люди. Открытая группа при переходе остаётся: «Просрочено» у одного, потом у другого. */
export function TodayTabs({ rows, group }: Readonly<{ rows: readonly TodayTabRow[]; group: TodayBand | null }>) {
  return (
    <div className="grid min-w-0 gap-1" data-today-tabs="">
      {rows.map((row) => (
        <SectionTabs
          key={row.label}
          label={row.label}
          value={row.value}
          tabs={row.tabs.map((tab) => ({ ...tab, href: todayHref(tab.key, group) }))}
          onValueChange={(key) => openTodayView(key, group)}
        />
      ))}
    </div>
  );
}
