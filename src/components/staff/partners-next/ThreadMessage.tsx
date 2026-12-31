import { B2B_KIND_OF_MESSAGE_LABELS, type B2bFeedItem } from "@/lib/v3/b2b";
import { chatTime } from "@/lib/v3/whatsapp-chat";
import { cn } from "@/lib/utils";

import { ChannelMark } from "./PartnerIcons";

function caption(item: B2bFeedItem): string {
  if (item.direction === "internal") return item.author === "agent" ? "Заметка агента" : "Заметка";
  if (item.direction === "in") return ["Партнёр", item.chatLabel].filter(Boolean).join(" · ");
  const kind = item.kind && item.kind !== "note" ? B2B_KIND_OF_MESSAGE_LABELS[item.kind] : null;
  return [item.author === "agent" ? "Агент" : "EVO", kind, item.chatLabel].filter(Boolean).join(" · ");
}

/** Сторона говорит, чьё сообщение: партнёр слева, мы справа, внутренняя заметка — по центру пунктиром. */
export function ThreadMessage({ item }: Readonly<{ item: B2bFeedItem }>) {
  return (
    <div data-direction={item.direction}
      className={cn("min-w-0 max-w-[85%] rounded-card border px-4 py-3",
        item.direction === "in" && "self-start border-border bg-surface",
        item.direction === "out" && "self-end border-transparent bg-accent-weak",
        item.direction === "internal" && "self-center border-dashed border-border-strong bg-bg")}>
      <p className="t-meta flex items-center gap-1.5 text-fg-2">
        <ChannelMark channel={item.channel} />
        <span className="min-w-0 truncate">{caption(item)}</span>
        <time dateTime={item.at} className="ml-auto shrink-0 pl-4 tabular-nums">{chatTime(item.at)}</time>
      </p>
      {item.subject ? <p className="t-item mt-2 break-words text-fg">{item.subject}</p> : null}
      <p className="t-body-compact mt-1 whitespace-pre-wrap break-words text-fg">{item.body || "Вложение"}</p>
    </div>
  );
}
