/**
 * «WhatsApp»: поиск по тексту сообщений (владелец 11.12.2026). Чистые части: вид строки «Найдено в сообщениях»,
 * отбор тех, кого список уже показал (по имени или номеру), и разбор вырезки на «обычный текст» и «совпадение».
 */
export type InboxMessageHit = Readonly<{
  /** Id чата; ссылка и `aria-current` строятся по нему. */
  id: string;
  person: string;
  phone: string | null;
  /** Время совпавшего сообщения, «ДД.ММ ЧЧ:ММ» (тот же вид, что у строки списка). */
  updatedAt: string;
  /** До 120 знаков вокруг совпадения, без переносов строк. */
  snippet: string;
  href: string;
}>;

/** Сколько чатов «Найдено в сообщениях» просим и показываем под списком. */
export const INBOX_MESSAGE_HITS_SHOWN = 20;

/**
 * Чаты, найденные только по тексту: те, что уже есть среди строк списка (имя, номер или тема), отбрасываются, порядок
 * сохраняется. Список — первая страница по имени и номеру; чат с более поздней страницы может попасть и сюда, и туда:
 * это честнее, чем прятать совпадение по тексту.
 */
export function textOnlyHits<T extends Readonly<{ conversationId: string }>>(
  hits: readonly T[],
  shownIds: Iterable<string>,
  max = INBOX_MESSAGE_HITS_SHOWN,
): readonly T[] {
  const shown = new Set(shownIds);
  return hits.filter((hit) => !shown.has(hit.conversationId)).slice(0, max);
}

export type SnippetPart = Readonly<{ text: string; match: boolean }>;

/**
 * Вырезка по частям: куски с совпадением (без учёта регистра) помечены `match`. Совпадает вся строка запроса целиком,
 * как ищет база. Если регистр меняет длину текста (редкие знаки), отдаётся один кусок без выделения: лучше без
 * подсветки, чем со сдвигом.
 */
export function splitSnippetByQuery(snippet: string, query: string): readonly SnippetPart[] {
  const needle = query.trim().toLowerCase();
  const haystack = snippet.toLowerCase();
  if (needle.length === 0 || haystack.length !== snippet.length) return [{ text: snippet, match: false }];
  const parts: SnippetPart[] = [];
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) break;
    if (at > from) parts.push({ text: snippet.slice(from, at), match: false });
    parts.push({ text: snippet.slice(at, at + needle.length), match: true });
    from = at + needle.length;
  }
  if (from < snippet.length) parts.push({ text: snippet.slice(from), match: false });
  return parts.length > 0 ? parts : [{ text: snippet, match: false }];
}
