import type { InboxCall } from "../../../lib/v3/inbox-calls.ts";
import { leadTimelineInView, type LeadTimelineEvent } from "../../../lib/v3/lead-timeline.ts";
import type { InboxNote } from "../../../lib/v3/inbox-notes.ts";
import { chatDayKey, chatDayLabel, type InboxChatMessage, type OutgoingBubble } from "../../../lib/v3/whatsapp-chat.ts";

export type FeedEntry =
  | Readonly<{ kind: "day"; key: string; label: string }>
  | Readonly<{ kind: "message"; key: string; message: InboxChatMessage }>
  | Readonly<{ kind: "outgoing"; key: string; bubble: OutgoingBubble }>
  | Readonly<{ kind: "event"; key: string; event: LeadTimelineEvent }>
  | Readonly<{ kind: "call"; key: string; call: InboxCall }>
  | Readonly<{ kind: "note"; key: string; note: InboxNote }>;

/** Отправка ещё идёт: «sent» принята и вот-вот станет сообщением ленты. */
const IN_TRANSIT: ReadonlySet<OutgoingBubble["state"]> = new Set(["sending", "queued", "sent"]);

/** Сколько после нажатия отправленные сообщения ещё считаются «тем же пакетом», что и неушедшие файлы браузера. */
const SAME_SEND_MS = 5 * 60_000;

/**
 * Файлы пакета, которые знает только этот браузер, помнят время нажатия, а сообщения перед ними получают время отправки.
 * Пока файл уходит или ждёт очереди, он стоит после уже отправленных. Отказ и неизвестный итог остаются на своём месте:
 * под новыми сообщениями старый файл попал бы в новый альбом с «Повторить», и его отправили бы дважды.
 */
function queuedFileAt(bubble: OutgoingBubble, messages: readonly InboxChatMessage[], bubbles: readonly OutgoingBubble[]): string {
  if (!bubble.isFile || bubble.key !== bubble.localRequestId || !IN_TRANSIT.has(bubble.state)) return bubble.at;
  const from = Date.parse(bubble.at);
  const sent = [
    ...messages.filter((message) => !message.inbound).map((message) => message.createdAt),
    ...bubbles.filter((other) => other.key !== other.localRequestId).map((other) => other.at),
  ];
  const latest = sent.reduce((found, at) => {
    const time = Date.parse(at);
    return time > found && time - from < SAME_SEND_MS ? time : found;
  }, from);
  // На миллисекунду позже: при равном времени очередь браузера иначе встала бы перед файлом, который уходит сейчас.
  return latest > from ? new Date(latest + 1).toISOString() : bubble.at;
}

/**
 * Лента: сообщения, очередь отправки, события CRM, звонки и заметки по лиду по времени, с разделителями дней. Пока выше есть
 * ещё не загруженные сообщения, ни отправки, ни события, ни звонки, ни заметки старше самого раннего загруженного сообщения не
 * показываются. Время сравнивается разобранным: сообщения и звонки приходят от разных чтений.
 */
export function feedEntries(
  messages: readonly InboxChatMessage[],
  bubbles: readonly OutgoingBubble[],
  events: readonly LeadTimelineEvent[],
  readAt: string,
  hasOlder: boolean,
  calls: readonly InboxCall[] = [],
  notes: readonly InboxNote[] = [],
): readonly FeedEntry[] {
  const oldest = messages[0]?.createdAt ?? null;
  const visibleBubbles = hasOlder && oldest ? bubbles.filter((bubble) => bubble.at >= oldest) : bubbles;
  const visibleCalls = hasOlder && oldest ? calls.filter((call) => Date.parse(call.startedAt) >= Date.parse(oldest)) : calls;
  const visibleNotes = hasOlder && oldest ? notes.filter((note) => Date.parse(note.at) >= Date.parse(oldest)) : notes;
  const timeline: Array<Readonly<{ at: string; entry: FeedEntry }>> = [
    ...messages.map((message) => ({ at: message.createdAt, entry: { kind: "message", key: `m:${message.id}`, message } as FeedEntry })),
    ...visibleBubbles.map((bubble) => ({ at: queuedFileAt(bubble, messages, bubbles), entry: { kind: "outgoing", key: `o:${bubble.key}`, bubble } as FeedEntry })),
    ...leadTimelineInView(events, oldest, hasOlder).map((event) => ({ at: event.at, entry: { kind: "event", key: event.key, event } as FeedEntry })),
    ...visibleCalls.map((call) => ({ at: call.startedAt, entry: { kind: "call", key: `c:${call.callId}`, call } as FeedEntry })),
    ...visibleNotes.map((note) => ({ at: note.at, entry: { kind: "note", key: `n:${note.id}`, note } as FeedEntry })),
  ].sort((left, right) => Date.parse(left.at) - Date.parse(right.at));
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

/** Ключ самой новой записи ленты, не считая событий CRM, звонков и заметок: по нему решается «Новые сообщения». */
export function newestFeedKey(entries: readonly FeedEntry[]): string {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry && entry.kind !== "event" && entry.kind !== "call" && entry.kind !== "note") return entry.key;
  }
  return "";
}
