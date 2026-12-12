/**
 * «Переписка» (`/messages`): поиск дела по тексту сообщения (миграция 443, владелец 11.12.2026). Чистые части без сервера и
 * React: допустимая длина запроса, терпимый разбор ответа базы и отбор «найдено только по тексту».
 * Разбор вырезки на «обычный текст» и «совпадение» общий с «WhatsApp» (`splitSnippetByQuery` в `inbox-search.ts`).
 */
export type CaseChatMessageHit = Readonly<{
  studentCaseId: string;
  studentDisplayName: string;
  messageId: string;
  /** Время совпавшего сообщения (ISO). */
  messageAt: string;
  /** До 120 знаков вокруг совпадения, без переносов строк. Тела сообщения целиком в ответе нет. */
  snippet: string;
}>;

/** Запрос от 3 до 100 знаков (как у 431 и у базы); короче и длиннее в базу не уходит. */
export const CASE_CHAT_MESSAGE_SEARCH_MIN = 3;
export const CASE_CHAT_MESSAGE_SEARCH_MAX = 100;
/** Сколько дел «Найдено в сообщениях» просим и показываем под списком. */
export const CASE_CHAT_MESSAGE_HITS_SHOWN = 20;

/** Запрос для поиска по тексту: обрезанные пробелы, либо null, если запрос короче 3 или длиннее 100 знаков. */
export function caseChatMessageSearchTerm(query: string | null | undefined): string | null {
  if (typeof query !== "string") return null;
  const term = query.trim();
  const length = Array.from(term).length;
  return length >= CASE_CHAT_MESSAGE_SEARCH_MIN && length <= CASE_CHAT_MESSAGE_SEARCH_MAX ? term : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * Ответ `staff_case_chat_message_search_v1`: терпимое чтение (лишние ключи строки игнорируются, негодные и повторные строки
 * отбрасываются, не массив — пусто). Читатель — дополнение к списку, поэтому он не бросает ошибку.
 */
export function decodeCaseChatMessageHits(data: unknown, limit = CASE_CHAT_MESSAGE_HITS_SHOWN): readonly CaseChatMessageHit[] {
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const hits: CaseChatMessageHit[] = [];
  for (const raw of data) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
    const row = raw as Record<string, unknown>;
    const { student_case_id: caseId, message_id: messageId, message_at: messageAt, student_display_name: name, snippet } = row;
    if (typeof caseId !== "string" || !UUID.test(caseId) || seen.has(caseId)) continue;
    if (typeof messageId !== "string" || !UUID.test(messageId)) continue;
    if (typeof messageAt !== "string" || !Number.isFinite(Date.parse(messageAt))) continue;
    if (typeof name !== "string" || name === "" || typeof snippet !== "string" || snippet === "") continue;
    seen.add(caseId);
    hits.push(Object.freeze({
      studentCaseId: caseId, studentDisplayName: name, messageId, messageAt, snippet: snippet.slice(0, 200),
    }));
  }
  return Object.freeze(hits.slice(0, Math.max(0, limit)));
}

/** Дела, найденные только по тексту: те, что уже есть среди строк списка (по имени студента), отбрасываются; порядок и предел сохраняются. */
export function textOnlyCaseHits(
  hits: readonly CaseChatMessageHit[],
  shownCaseIds: Iterable<string>,
  max = CASE_CHAT_MESSAGE_HITS_SHOWN,
): readonly CaseChatMessageHit[] {
  const shown = new Set(shownCaseIds);
  return Object.freeze(hits.filter((hit) => !shown.has(hit.studentCaseId)).slice(0, max));
}

/** Список очереди плюс «Найдено в сообщениях»: дела, уже показанные по имени, не повторяются; нет совпавших — поля нет. */
export function withMessageHits<T extends Readonly<{ list: Readonly<{ rows: readonly Readonly<{ studentCaseId: string }>[] }> }>>(
  read: T,
  found: readonly CaseChatMessageHit[],
): T | (T & Readonly<{ messageHits: readonly CaseChatMessageHit[] }>) {
  const messageHits = textOnlyCaseHits(found, read.list.rows.map((row) => row.studentCaseId));
  return messageHits.length > 0 ? { ...read, messageHits } : read;
}
