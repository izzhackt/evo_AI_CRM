import Link from "next/link";

import { splitSnippetByQuery } from "@/lib/v3/inbox-search";
import { cn } from "@/lib/utils";

/** Одна строка «Найдено в сообщениях»: кто, когда и кусок сообщения. Откуда она (WhatsApp, переписка по делу) — не важно. */
export type MessageSearchHitView = Readonly<{
  id: string;
  /** Имя человека или студента; полное имя или номер — в подсказке. */
  title: string;
  titleHint?: string;
  /** Готовая подпись времени совпавшего сообщения. */
  time: string;
  /** До 120 знаков вокруг совпадения, без переносов строк. */
  snippet: string;
  href: string;
}>;

/**
 * «Найдено в сообщениях»: общий блок списков «WhatsApp» (`/inbox`) и «Переписка» (`/messages`). Строка — ссылка в чат: имя,
 * время и вырезка, где совпадение выделено весом (`<mark>` без цвета и фона). Блок стоит под списком по имени и не участвует
 * в его листании. Обёртку (`li` списка или `section`) и метки для проверок задаёт вызывающий.
 */
export function MessageSearchHits({ hits, query, activeId, scroll, itemAttrs, snippetTestId }: Readonly<{
  hits: readonly MessageSearchHitView[];
  query: string | null;
  activeId: string | null;
  scroll?: boolean;
  /** Атрибуты строки списка (`data-testid`, id чата) — у каждого экрана свои. */
  itemAttrs?: (hit: MessageSearchHitView) => Readonly<Record<string, string>>;
  snippetTestId?: string;
}>) {
  if (hits.length === 0) return null;
  return (
    <>
      <h2 className="t-label px-4 pb-1 pt-3 text-fg-2">Найдено в сообщениях</h2>
      <ul>
        {hits.map((hit) => (
          <li key={hit.id} {...itemAttrs?.(hit)}>
            <Link
              href={hit.href}
              scroll={scroll}
              aria-current={hit.id === activeId ? "page" : undefined}
              className={cn(
                "flex min-h-16 w-full flex-col justify-center gap-0.5 px-4 py-2.5 text-start focus-visible:-outline-offset-2",
                hit.id === activeId ? "bg-accent-weak" : "hover:bg-surface-2",
              )}
            >
              <span className="flex w-full items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate t-item text-fg" title={hit.titleHint ?? hit.title}>{hit.title}</span>
                <span className="t-meta shrink-0 font-mono tabular-nums text-fg-3">{hit.time}</span>
              </span>
              <span className="t-meta line-clamp-2 break-words text-fg-2" data-testid={snippetTestId}>
                {splitSnippetByQuery(hit.snippet, query ?? "").map((part, index) => part.match
                  ? <mark key={index} className="bg-transparent font-semibold text-fg">{part.text}</mark>
                  : <span key={index}>{part.text}</span>)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
