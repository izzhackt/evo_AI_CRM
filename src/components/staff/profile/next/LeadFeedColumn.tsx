import Link from "next/link";

import { Button } from "@/components/ui/button";

import type { LeadNextSource } from "../card/lead-card-types";
import { LeadColumnFrame } from "../LeadColumnFrame";

/** Прокрутка записей привязана к низу без JS: `flex-col-reverse` с одним потомком, внутри строки в обычном порядке. */
const STREAM = "flex max-h-[min(75dvh,48rem)] min-w-0 flex-col-reverse overflow-y-auto overscroll-contain focus-visible:outline-2 "
  + "focus-visible:-outline-offset-2 focus-visible:outline-focus-ring @4xl:max-h-none @4xl:min-h-40 @4xl:flex-1";

/** Страницы заметок: более ранние — над потоком, возврат к последним — под ним; адреса прежние. */
function NotesPage({ href, label }: Readonly<{ href: string; label: string }>) {
  return <div className="flex justify-center py-1"><Button asChild variant="ghost"><Link href={href} prefetch={false}>{label}</Link></Button></div>;
}

/**
 * Лид без переписки (или без права читать её): та же колонка до низа окна. Записи и звонки читаются как чат — новые
 * внизу; поле заметки и «Задача» прижаты к низу, сбой чтения звонков — прямо над ними.
 */
export function LeadFeedColumn({ feed }: Readonly<{ feed: LeadNextSource["feed"] }>) {
  // Строки приходят новыми вперёд (`leadFeed`).
  const rows = [...feed.rows].reverse();
  return (
    <LeadColumnFrame title="Заметки и события" extras={feed.submissions}>
      <div role="region" aria-label="Заметки и события лида" tabIndex={0} className={STREAM}>
        <div className="px-4">
          {feed.olderHref ? <NotesPage href={feed.olderHref} label="Ранее" /> : null}
          {feed.callsShown !== null ? <p className="py-2 t-meta text-fg-2" data-testid="v3-calls-more">Показаны последние {feed.callsShown} звонков.</p> : null}
          {rows.length > 0
            ? <ol className="divide-y divide-border" data-testid="v3-lead-feed-items">{rows}</ol>
            : <p className="py-3 t-body-compact text-fg-3">Заметок пока нет.</p>}
          {feed.latestHref ? <NotesPage href={feed.latestHref} label="К последним" /> : null}
        </div>
      </div>
      {feed.callsUnavailable || feed.composer ? (
        <div className="shrink-0 border-t border-border bg-surface px-4 pb-3 pt-2.5">
          {feed.callsUnavailable}
          {feed.composer}
        </div>
      ) : null}
    </LeadColumnFrame>
  );
}
