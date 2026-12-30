import { PROFILE_GROUP_LABELS } from "@/lib/student-profile-fields";
import type { AnketaSection } from "@/lib/v3/case-anketa-view";

import { AnketaEntryBlock, AnketaRows } from "./AnketaRows";

/**
 * Раздел анкеты без своей рамки (рамка одна - у «Анкеты»). Пустое - одной строкой: полный список открывается по ней же;
 * пустое обязательное названо всегда.
 */
export function AnketaGroup({ section, action }: Readonly<{ section: AnketaSection; action?: React.ReactNode }>) {
  const title = PROFILE_GROUP_LABELS[section.group];
  const mixed = !section.allUnconfirmed;
  const id = `anketa-${section.group}`;
  return (
    <section aria-labelledby={id} className="min-w-0 break-inside-avoid border-t border-border py-3" data-testid={id}>
      <div className="flex min-h-8 items-center justify-between gap-3">
        <h3 id={id} className="t-item min-w-0 text-fg">
          {title}
          {section.allUnconfirmed ? <span className="ms-2 t-caption text-fg-3">не проверено</span> : null}
        </h3>
        {action}
      </div>
      <AnketaRows rows={section.rows} mixed={mixed} />
      {section.entries.length > 0 ? (
        <div className="grid grid-cols-1 gap-1">{section.entries.map((entry) => <AnketaEntryBlock key={entry.id} entry={entry} mixed={mixed} />)}</div>
      ) : null}
      {section.missingRequired.length > 0 ? (
        <p className="pt-1 t-body-compact text-fg" data-testid="v3-anketa-required">
          <span className="text-danger">Нет обязательных:</span> {section.missingRequired.join(", ")}
        </p>
      ) : null}
      {section.empty.length > 0 ? (
        <details className="group/empty pt-1" data-testid="v3-anketa-empty">
          <summary className="flex min-h-8 cursor-pointer list-none items-baseline gap-1 rounded-nav t-body-compact text-fg-3 [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 truncate group-open/empty:hidden">Пусто: {section.empty.join(", ")}</span>
            <span className="hidden group-open/empty:inline">Пусто:</span>
            <span className="shrink-0 text-fg-2 underline underline-offset-4 group-open/empty:hidden">все</span>
            <span className="hidden shrink-0 text-fg-2 underline underline-offset-4 group-open/empty:inline">свернуть</span>
          </summary>
          <p className="t-body-compact text-fg-3">{section.empty.join(", ")}</p>
        </details>
      ) : null}
    </section>
  );
}
