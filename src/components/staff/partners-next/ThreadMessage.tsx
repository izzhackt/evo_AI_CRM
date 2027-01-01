import type { B2bFeedItem } from "@/lib/v3/b2b";
import { chatTime } from "@/lib/v3/whatsapp-chat";
import { cn } from "@/lib/utils";

import { ChannelMark } from "./PartnerIcons";

/** Чьё сообщение, говорит сторона; словом — только то, чего по ней не видно: заметка или агент. */
function authorWord(item: B2bFeedItem): string | null {
  if (item.direction === "internal") return item.author === "agent" ? "Заметка агента" : "Заметка";
  return item.direction === "out" && item.author === "agent" ? "Агент" : null;
}

/** Сторона говорит, чьё сообщение: партнёр слева, мы справа, внутренняя заметка — по центру без заливки. */
export function ThreadMessage({ item, subject, showChat }: Readonly<{ item: B2bFeedItem; subject: string | null; showChat: boolean }>) {
  const author = authorWord(item);
  return (
    <div data-direction={item.direction}
      className={cn("min-w-0 max-w-[85%] rounded-card border px-4 py-3",
        item.direction === "in" && "self-start border-border bg-surface",
        item.direction === "out" && "self-end border-transparent bg-accent-weak",
        item.direction === "internal" && "self-center border-border bg-bg")}>
      <p className="t-meta flex items-center gap-1.5 text-fg-2">
        <ChannelMark channel={item.channel} />
        {item.direction === "internal" ? null : <span className="sr-only">{item.direction === "in" ? "Партнёр" : "EVO"}</span>}
        {author ? <span className="shrink-0">{author}</span> : null}
        {/* Который из двух чатов — только когда их правда два. */}
        {showChat && item.chatLabel ? <span className="min-w-0 truncate">{item.chatLabel}</span> : null}
        <time dateTime={item.at} className="shrink-0 tabular-nums">{chatTime(item.at)}</time>
      </p>
      {subject ? <p className="t-item mt-2 break-words text-fg">{subject}</p> : null}
      <p className="t-body-compact mt-1 whitespace-pre-wrap break-words text-fg">{item.body || "Вложение"}</p>
    </div>
  );
}
