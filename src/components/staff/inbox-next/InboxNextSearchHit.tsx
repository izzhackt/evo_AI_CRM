import Link from "next/link";

import { splitSnippetByQuery, type InboxMessageHit } from "@/lib/v3/inbox-search";
import { cn } from "@/lib/utils";

/**
 * «Найдено в сообщениях»: чаты, где искомое слово нашлось только в тексте переписки (не в имени и не в номере). Строка —
 * ссылка на чат: имя, время совпавшего сообщения и вырезка, где совпадение выделено весом (`<mark>` без цвета и фона).
 * Блок стоит под списком и не участвует в его курсоре: «Ранее →» листает только чаты по имени и номеру.
 */
export function InboxNextSearchHits({ hits, query, activeId }: Readonly<{
  hits: readonly InboxMessageHit[];
  query: string | null;
  activeId: string | null;
}>) {
  if (hits.length === 0) return null;
  return (
    <li data-testid="v3-inbox-message-hits" className="border-b border-border">
      <h2 className="t-label px-4 pb-1 pt-3 text-fg-2">Найдено в сообщениях</h2>
      <ul>
        {hits.map((hit) => (
          <li key={hit.id} data-testid="v3-inbox-message-hit" data-conversation-id={hit.id}>
            <Link
              href={hit.href}
              aria-current={hit.id === activeId ? "page" : undefined}
              className={cn(
                "flex min-h-16 w-full flex-col justify-center gap-0.5 px-4 py-2.5 text-start focus-visible:-outline-offset-2",
                hit.id === activeId ? "bg-accent-weak" : "hover:bg-surface-2",
              )}
            >
              <span className="flex w-full items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate t-item text-fg" title={hit.phone ? `${hit.person} · ${hit.phone}` : hit.person}>{hit.person}</span>
                <span className="t-meta shrink-0 font-mono tabular-nums text-fg-3">{hit.updatedAt}</span>
              </span>
              <span className="t-meta line-clamp-2 break-words text-fg-2" data-testid="v3-inbox-message-hit-snippet">
                {splitSnippetByQuery(hit.snippet, query ?? "").map((part, index) => part.match
                  ? <mark key={index} className="bg-transparent font-semibold text-fg">{part.text}</mark>
                  : <span key={index}>{part.text}</span>)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </li>
  );
}
