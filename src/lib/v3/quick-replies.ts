/**
 * «/» в поле ответа WhatsApp (решение владельца 11.12.2026): готовые тексты из специальной папки «Базы знаний».
 * Чистая логика без React и сервера: где в тексте «/», какие ответы подходят и что получится после вставки.
 * Выбранный текст только вставляется в поле — сотрудник правит его и отправляет сам.
 */
import { findTextTrigger, type TextTrigger } from "../text-trigger.ts";

/** Постоянный код папки в `kb_nodes.source_key`; название папки можно менять (CLAUDE.md, «Постоянные коды»). */
export const QUICK_REPLIES_FOLDER_CODE = "inbox.quick_replies";
/** Предел текста одного сообщения WhatsApp (как `WHATSAPP_CHAT_TEXT_LIMIT`). */
export const QUICK_REPLY_BODY_LIMIT = 3000;
export const QUICK_REPLY_MENU_LIMIT = 50;
/** Начало подписи отправленного файла (миграции 462, 506). Так сервер узнаёт, что за отправкой стоит файл. */
export const QUICK_REPLY_FILE_PREFIX = "📎 ";
/**
 * Подпись файла в переписке, как её считает база (506): название пакета и имя файла. Имя, начинающееся с названия, идёт одно.
 */
export function quickReplyFileCaption(name: string, pack?: string): string {
  if (!pack || name.toLowerCase().startsWith(pack.toLowerCase())) return `${QUICK_REPLY_FILE_PREFIX}${name}`;
  return `${QUICK_REPLY_FILE_PREFIX}${Array.from(pack).slice(0, 80).join("")} · ${name}`;
}

/** Что лежит за подписью файла: название пакета (если его называет подпись), имя файла и вид по расширению. */
export type QuickReplyFileCaption = Readonly<{ pack: string | null; name: string; kind: "photo" | "video" | "document" }>;
const FILE_CAPTION_EXTENSION = /\.(?:jpe?g|png|mp4|pdf)$/iu;

/**
 * Обратное к `quickReplyFileCaption`, только для показа. Узнаёт ровно эту форму: начало «📎 », одна строка, расширение
 * файла пакета. Набранный человеком текст и метка Wazzup «📎 Фото — откройте в …» сюда не подходят и остаются на экране.
 */
export function parseQuickReplyFileCaption(body: string): QuickReplyFileCaption | null {
  if (!body.startsWith(QUICK_REPLY_FILE_PREFIX) || body.includes("\n") || !FILE_CAPTION_EXTENSION.test(body)) return null;
  const rest = body.slice(QUICK_REPLY_FILE_PREFIX.length);
  const cut = rest.lastIndexOf(" · ");
  const name = cut < 0 ? rest : rest.slice(cut + 3);
  if (name === "") return null;
  const lower = name.toLowerCase();
  const kind = lower.endsWith(".pdf") ? "document" : lower.endsWith(".mp4") ? "video" : "photo";
  return Object.freeze({ pack: cut < 0 ? null : rest.slice(0, cut), name, kind });
}

/** Файл пакета, который прикладывается к сообщению. */
export type QuickReplyAttachment = Readonly<{ id: string; name: string }>;
/**
 * Ответ в «/». `files` прикладываются, `links` (файлы больше 10 МБ) встают в текст строками, `summary` говорит, что в пакете
 * («5 фото · 2 видео»).
 */
export type QuickReply = Readonly<{
  id: string; title: string; body: string;
  files?: readonly QuickReplyAttachment[]; links?: readonly string[]; summary?: string;
}>;

/** Что встаёт в поле: текст пакета и ссылки на большие файлы. */
export function quickReplyText(reply: QuickReply): string {
  return [reply.body, ...(reply.links ?? [])].filter((part) => part.trim() !== "").join("\n");
}
export type SlashTrigger = TextTrigger;

/** Терпимое чтение: чужие поля и битые строки пропускаются, не ломая список. */
export function parseQuickReplies(raw: unknown): QuickReply[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item): QuickReply[] => {
    if (!item || typeof item !== "object") return [];
    const { id, title, body } = item as Record<string, unknown>;
    if (typeof id !== "string" || typeof title !== "string" || typeof body !== "string") return [];
    if (!title.trim() || !body.trim() || body.length > QUICK_REPLY_BODY_LIMIT) return [];
    return [{ id, title: title.trim(), body }];
  });
}

/** «/» в начале поля или после пробела/перевода строки; запрос — слово без пробелов от «/» до курсора. */
export function findSlashTrigger(text: string, caret: number): SlashTrigger | null {
  return findTextTrigger(text, caret, "/");
}

const norm = (value: string) => value.toLocaleLowerCase("ru").replaceAll("ё", "е");

/** Заголовок с начала, потом с начала слова, потом внутри заголовка, потом по тексту; пустой запрос — все. */
export function filterQuickReplies(replies: readonly QuickReply[], query: string): QuickReply[] {
  const needle = norm(query.trim());
  if (!needle) return replies.slice(0, QUICK_REPLY_MENU_LIMIT);
  const rank = (reply: QuickReply): number => {
    const title = norm(reply.title);
    if (title.startsWith(needle)) return 0;
    if (title.split(/[\s,.:;()«»"-]+/u).some((word) => word.startsWith(needle))) return 1;
    if (title.includes(needle)) return 2;
    return norm(reply.body).includes(needle) ? 3 : 4;
  };
  return replies
    .map((reply, order) => ({ reply, order, score: rank(reply) }))
    .filter((entry) => entry.score < 4)
    .sort((a, b) => a.score - b.score || a.order - b.order)
    .slice(0, QUICK_REPLY_MENU_LIMIT)
    .map((entry) => entry.reply);
}

/** «/запрос» заменяется текстом ответа; курсор встаёт после вставки. */
export function applyQuickReply(text: string, trigger: SlashTrigger, reply: QuickReply): { value: string; caret: number } {
  const inserted = quickReplyText(reply);
  const value = text.slice(0, trigger.start) + inserted + text.slice(trigger.end);
  return { value, caret: trigger.start + inserted.length };
}

/** Одна строка предпросмотра: переводы строк и повторные пробелы сворачиваются. */
export function previewLine(body: string): string {
  return body.replace(/\s+/gu, " ").trim();
}
