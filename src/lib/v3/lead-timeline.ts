import { leadTimelineLine } from "./wording.ts";

/**
 * События CRM по лиду для ленты чата (миграция 432). Читатель терпимый: лишние ключи игнорируются, неизвестный код
 * или строка без слов отбрасываются, остальное остаётся. Здесь только чистые функции: чтение базы — в `lead-timeline-source.ts`.
 */
export type LeadTimelineEvent = Readonly<{
  /** Стабильный ключ строки в ленте. */
  key: string;
  at: string;
  /** Постоянный код события (миграция 432). */
  code: string;
  /** Готовая строка без времени: «Этап: Консультация · Бермет С.». */
  text: string;
  /** Полное имя исполнителя для подсказки; нет — null. */
  actorName: string | null;
  /** «Результат» выполненной задачи (471); нет — null. */
  result: string | null;
}>;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

export function parseLeadTimelineEvents(raw: unknown): readonly LeadTimelineEvent[] {
  if (!Array.isArray(raw)) return Object.freeze([]);
  const events: LeadTimelineEvent[] = [];
  for (const item of raw) {
    const row = record(item);
    const code = row ? textOrNull(row.code) : null;
    const at = row ? textOrNull(row.occurredAt) : null;
    if (!row || !code || !at || !Number.isFinite(new Date(at).getTime())) continue;
    const payload: Record<string, string | null> = {};
    for (const [name, value] of Object.entries(record(row.payload) ?? {})) payload[name] = textOrNull(value);
    const actorName = textOrNull(row.actorName);
    const text = leadTimelineLine(code, payload, actorName);
    if (text === null) continue;
    // Причина передачи (518) в ключ не входит: открытый чат, прочитавший событие без неё, получит ту же строку, а не вторую.
    const same = payload.reason ? leadTimelineLine(code, { ...payload, reason: null }, actorName) : text;
    events.push(Object.freeze({ key: `e:${code}:${at}:${textOrNull(row.actorMembershipId) ?? ""}:${same}`, at, code, text, actorName, result: code === "task_done" ? payload.result ?? null : null }));
  }
  return Object.freeze(events);
}

/** Однажды показанные события остаются; повтор по ключу заменяется. */
export function mergeLeadTimelineEvents(
  known: readonly LeadTimelineEvent[],
  next: readonly LeadTimelineEvent[],
): readonly LeadTimelineEvent[] {
  const byKey = new Map(known.map((event) => [event.key, event]));
  for (const event of next) byKey.set(event.key, event);
  return Object.freeze([...byKey.values()].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.key < b.key ? -1 : 1)));
}

/**
 * События, которые попадают в ленту: пока выше есть ещё не загруженные сообщения, строки старше самого раннего
 * загруженного сообщения не показываются (иначе они повисли бы над пустотой); без сообщений событий нет.
 */
export function leadTimelineInView(
  events: readonly LeadTimelineEvent[],
  oldestMessageAt: string | null,
  hasOlder: boolean,
): readonly LeadTimelineEvent[] {
  if (oldestMessageAt === null) return Object.freeze([]);
  return hasOlder ? Object.freeze(events.filter((event) => event.at >= oldestMessageAt)) : events;
}
