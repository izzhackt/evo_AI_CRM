import { formatDateTimeRu } from "@/lib/v3/ai-agents-view";
import { B2B_CHANNEL_LABELS, B2B_KIND_OF_MESSAGE_LABELS, type B2bFeedItem } from "@/lib/v3/b2b";
import { cn } from "@/lib/utils";

function who(item: B2bFeedItem): string {
  if (item.direction === "internal") return "Заметка";
  const side = item.direction === "in" ? "Партнёр" : item.author === "agent" ? "Агент" : "EVO";
  const kind = item.kind && item.kind !== "note" && item.direction === "out" ? B2B_KIND_OF_MESSAGE_LABELS[item.kind] : null;
  return [side, B2B_CHANNEL_LABELS[item.channel], item.chatLabel, kind].filter(Boolean).join(" · ");
}

/** Одна лента: письма, чаты, записанные ответы и заметки по времени. */
export function PartnerFeed({ items, nowIso }: Readonly<{ items: readonly B2bFeedItem[]; nowIso: string }>) {
  if (items.length === 0) return <p className="t-body-compact text-fg-3">Переписки пока нет.</p>;
  return (
    <ol className="grid gap-2" aria-label="Переписка">
      {items.map((item) => (
        <li key={item.id}
          className={cn("max-w-[72ch] rounded-card border border-border px-3 py-2",
            item.direction === "out" ? "justify-self-end bg-surface-2" : "bg-surface",
            item.direction === "internal" && "border-dashed")}>
          <p className="t-caption text-fg-3">{who(item)} · {formatDateTimeRu(item.at, nowIso)}</p>
          {item.subject ? <p className="t-label text-fg">{item.subject}</p> : null}
          <p className="t-body-compact whitespace-pre-wrap break-words text-fg">{item.body || "Вложение"}</p>
        </li>
      ))}
    </ol>
  );
}
