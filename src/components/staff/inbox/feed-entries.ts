import { leadTimelineInView, type LeadTimelineEvent } from "../../../lib/v3/lead-timeline.ts";
import { chatDayKey, chatDayLabel, type InboxChatMessage, type OutgoingBubble } from "../../../lib/v3/whatsapp-chat.ts";

export type FeedEntry =
  | Readonly<{ kind: "day"; key: string; label: string }>
  | Readonly<{ kind: "message"; key: string; message: InboxChatMessage }>
  | Readonly<{ kind: "outgoing"; key: string; bubble: OutgoingBubble }>
  | Readonly<{ kind: "event"; key: string; event: LeadTimelineEvent }>;

/**
 * Лента: сообщения, очередь отправки и события CRM по времени, с разделителями дней. Пока выше есть ещё не
 * загруженные сообщения, ни отправки, ни события старше самого раннего загруженного сообщения не показываются.
 */
export function feedEntries(
  messages: readonly InboxChatMessage[],
  bubbles: readonly OutgoingBubble[],
  events: readonly LeadTimelineEvent[],
  readAt: string,
  hasOlder: boolean,
): readonly FeedEntry[] {
  const oldest = messages[0]?.createdAt ?? null;
  const visibleBubbles = hasOlder && oldest ? bubbles.filter((bubble) => bubble.at >= oldest) : bubbles;
  const timeline: Array<Readonly<{ at: string; entry: FeedEntry }>> = [
    ...messages.map((message) => ({ at: message.createdAt, entry: { kind: "message", key: `m:${message.id}`, message } as FeedEntry })),
    ...visibleBubbles.map((bubble) => ({ at: bubble.at, entry: { kind: "outgoing", key: `o:${bubble.key}`, bubble } as FeedEntry })),
    ...leadTimelineInView(events, oldest, hasOlder).map((event) => ({ at: event.at, entry: { kind: "event", key: event.key, event } as FeedEntry })),
  ].sort((left, right) => (left.at < right.at ? -1 : left.at > right.at ? 1 : 0));
  const entries: FeedEntry[] = [];
  let day = "";
  for (const item of timeline) {
    const key = chatDayKey(item.at);
    if (key && key !== day) {
      day = key;
      entries.push({ kind: "day", key: `d:${key}`, label: chatDayLabel(item.at, readAt) });
    }
    entries.push(item.entry);
  }
  return entries;
}

/** Ключ самой новой записи ленты, не считая событий CRM: по нему решается «Новые сообщения». */
export function newestFeedKey(entries: readonly FeedEntry[]): string {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry && entry.kind !== "event") return entry.key;
  }
  return "";
}
