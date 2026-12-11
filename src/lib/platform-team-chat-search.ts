import { isTeamChatChannel, teamChatUuid, type TeamChatChannelKey, type TeamChatFailure } from "./platform-team-chat.ts";

/** Поиск по сообщениям «Командного чата» (миграция 435): запрос 3–100 знаков, до 50 совпадений. */
export const TEAM_CHAT_SEARCH_MIN = 3;
export const TEAM_CHAT_SEARCH_MAX = 100;
export const TEAM_CHAT_SEARCH_LIMIT = 50;

export type TeamChatSearchHit = Readonly<{
  messageId: string; channel: TeamChatChannelKey; createdAt: string;
  /** «Айгерим С.»; полное имя — в подсказке. */
  authorShortName: string; authorName: string; snippet: string;
}>;
export type TeamChatSearchResult = Readonly<{ status: "ready"; hits: readonly TeamChatSearchHit[] } | { status: TeamChatFailure }>;

/** Запрос без крайних пробелов, если он в границах 3..100 знаков; иначе `null` (в базу такой запрос не уходит). */
export function teamChatSearchQuery(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const query = value.trim();
  const length = Array.from(query).length;
  return length >= TEAM_CHAT_SEARCH_MIN && length <= TEAM_CHAT_SEARCH_MAX ? query : null;
}

/**
 * Терпимое чтение (правило «терпимое чтение, строгая запись»): лишние ключи строки игнорируются, негодная строка отбрасывается,
 * а не роняет поиск; полного имени нет — подсказка берёт короткое.
 */
export function decodeTeamChatSearchHits(data: unknown): readonly TeamChatSearchHit[] {
  if (!Array.isArray(data)) return [];
  const hits: TeamChatSearchHit[] = [];
  for (const raw of data) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
    const row = raw as Record<string, unknown>;
    if (!teamChatUuid(row.message_id) || !isTeamChatChannel(row.channel_key)) continue;
    if (typeof row.created_at !== "string" || !Number.isFinite(Date.parse(row.created_at))) continue;
    if (typeof row.snippet !== "string" || row.snippet === "" || typeof row.author_short_name !== "string") continue;
    hits.push(Object.freeze({
      messageId: row.message_id, channel: row.channel_key, createdAt: row.created_at,
      authorShortName: row.author_short_name, authorName: typeof row.author_name === "string" ? row.author_name : row.author_short_name,
      snippet: row.snippet.slice(0, 200),
    }));
  }
  return Object.freeze(hits.slice(0, TEAM_CHAT_SEARCH_LIMIT));
}
