import Link from "next/link";

import { EmptyState } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { b2bRepeatsSubject, b2bThreadSubject, type B2bFeedItem } from "@/lib/v3/b2b";
import { chatDayKey } from "@/lib/v3/whatsapp-chat";

import { dayWord } from "./dates";
import { ThreadMessage } from "./ThreadMessage";
import { ThreadScroll } from "./ThreadScroll";

/** Письма, чаты, записанные ответы и заметки одной лентой с разделителями дней; открыта на последнем сообщении. */
export function PartnerThread({ items, total, earlierHref, nowIso, letter }: Readonly<{
  items: readonly B2bFeedItem[]; /** Сколько сообщений всего: показаны последние. */ total: number; earlierHref: string;
  nowIso: string; /** Под лентой ждёт письмо. */ letter: boolean;
}>) {
  if (items.length === 0) {
    return (
      <div className={`flex flex-1 items-center justify-center ${letter ? "min-h-16" : "min-h-40"}`}>
        <EmptyState title="Ещё не писали" />
      </div>
    );
  }
  const showChat = new Set(items.map((item) => item.chatLabel).filter(Boolean)).size > 1;
  // «Re: …» с той же темой, что уже стоит выше, не повторяется.
  const subjects = items.map((item, index) =>
    item.subject && !b2bRepeatsSubject(item.subject, b2bThreadSubject(items.slice(0, index))) ? item.subject : null);
  return (
    <ThreadScroll count={items.length} newest={items[items.length - 1].id} compact={letter}>
      <ol className="mx-auto flex min-h-full max-w-[44rem] flex-col justify-end gap-3 px-5 py-5" aria-label="Переписка">
        {total > items.length ? (
          <li className="self-center">
            <Button asChild variant="outline">
              {/* Ранние сообщения добавляются сверху; набранное под перепиской остаётся. */}
              <Link href={earlierHref} prefetch={false} scroll={false} data-keeps-input="">
                Показать раньше <span className="tabular-nums text-fg-3">ещё {total - items.length}</span>
              </Link>
            </Button>
          </li>
        ) : null}
        {items.map((item, index) => {
          const day = chatDayKey(item.at);
          const first = index === 0 || chatDayKey(items[index - 1].at) !== day;
          return (
            <li key={item.id} className="flex flex-col gap-3">
              {first ? <p className="t-meta self-center py-1 text-fg-2">{dayWord(item.at, nowIso)}</p> : null}
              <ThreadMessage item={item} subject={subjects[index]} showChat={showChat} />
            </li>
          );
        })}
      </ol>
    </ThreadScroll>
  );
}
