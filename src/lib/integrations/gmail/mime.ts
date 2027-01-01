// Письмо Gmail → запись для базы и обратно: адреса, заголовки, текст без истории переписки, имена вложений.
import type { GmailMessage, GmailPart } from "./api.ts";
import { maskSecrets } from "./mask.ts";

/** Ключи ровно те, что принимает `b2b_gmail_store_v1`. */
export type GmailLetter = Readonly<{
  gmailId: string; threadId: string; messageId: string | null; at: string; from: string;
  to: readonly string[]; cc: readonly string[]; bcc: readonly string[]; subject: string; body: string; ownText: string;
  sender: string; recipients: string; attachments: readonly string[]; sent: boolean; bulk: boolean;
  /** Метка попытки отправки из CRM (`ATTEMPT_HEADER`): по ней письмо в «Отправленных» сходится со своей записью. */
  attempt: string | null;
}>;

const SKIPPED_LABELS = ["DRAFT", "SPAM", "TRASH", "CHAT"];
const EMAIL = /^[^\s@"<>()[\]\\,;:]+@[^\s@"<>()[\]\\,;:]+\.[^\s@"<>()[\]\\,;:]+$/u;
const ATTEMPT_HEADER = "x-evo-attempt";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
/** Пределы до разбора: письмо присылает кто угодно, длинный вход не должен подвешивать синхронизацию. */
const HEADER_LIMIT = 20_000;
const TEXT_LIMIT = 200_000;

const clip = (value: string, max: number) => value.replaceAll("\u0000", "").slice(0, max).toWellFormed();

const header = (part: GmailPart | undefined, name: string) =>
  part?.headers?.find((item) => item.name.toLowerCase() === name)?.value ?? "";

/** Байты в текст. Gmail часто уже отдаёт UTF-8, поэтому сначала строгий UTF-8, потом названная кодировка. */
function decodeBytes(bytes: Uint8Array, charset: string): string {
  const declared = charset.toLowerCase();
  if (!(declared.startsWith("iso-2022") && bytes.includes(0x1b))) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch { /* не UTF-8 — ниже названная кодировка */ }
  }
  try {
    return new TextDecoder(declared).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

/** Заголовки с `=?charset?B|Q?…?=` (RFC 2047). */
export function decodeHeader(value: string): string {
  return value.replace(/(\?=)[ \t\r\n]+(?==\?)/gu, "$1")
    .replace(/=\?([^?\s]+)\?([bq])\?([^?\s]*)\?=/giu, (_all, charset: string, encoding: string, text: string) => {
      const bytes = encoding.toLowerCase() === "b" ? Buffer.from(text, "base64")
        : Buffer.from(text.replaceAll("_", " ").replace(/=([0-9a-f]{2})/giu, (_hex, code: string) =>
          String.fromCharCode(Number.parseInt(code, 16))), "latin1");
      return decodeBytes(bytes, charset.split("*")[0]);
    });
}

type AddressList = Readonly<{ addresses: string[]; grouped: boolean; broken: boolean }>;

/**
 * Разбор списка адресов по RFC 5322. Комментарии вложенные, а кавычки, скобки и угловые скобки обязаны закрываться:
 * иначе весь заголовок считается непонятным и ни одного адреса из него не берётся (подделка отправителя через
 * «адрес внутри комментария» не проходит).
 */
function parseAddresses(value: string): AddressList {
  const addresses = new Set<string>();
  let text = "", angle: string | null = null, after = "", depth = 0, quoted = false, open = false;
  let grouped = false, broken = value.length > HEADER_LIMIT, dirty = false;
  const finish = () => {
    const found = (angle === null ? text : angle).trim().toLowerCase();
    if (!dirty && (angle === null || !after.trim()) && EMAIL.test(found)) addresses.add(found);
    text = ""; angle = null; after = ""; dirty = false;
  };
  const add = (piece: string) => {
    if (open) angle += piece;
    else if (angle === null) text += piece;
    else after += piece;
  };
  for (let index = 0; index < value.length && !broken; index += 1) {
    const char = value[index];
    if (char === "\\" && (quoted || depth > 0)) { index += 1; continue; }
    if (depth > 0) {
      depth += char === "(" ? 1 : char === ")" ? -1 : 0;
      if (depth === 0) add(" ");
    } else if (quoted) {
      if (char === "\"") quoted = false;
    } else if (char === "(") depth = 1;
    // Кавычки остаются меткой: в имени отправителя они допустимы, внутри адреса — нет.
    else if (char === "\"") { quoted = true; add("\""); }
    else if (char === "<") { if (open || angle !== null) dirty = true; angle = ""; open = true; }
    else if (char === ">") { if (!open) dirty = true; open = false; }
    else if (!open && (char === "," || char === ";")) finish();
    // «Группа: адреса;» — имя группы отбрасывается; в «From» группа не принимается.
    else if (!open && char === ":") { if (angle !== null) dirty = true; else text = ""; grouped = true; }
    else add(char);
  }
  broken ||= depth > 0 || quoted || open;
  if (!broken) finish();
  return { addresses: broken ? [] : [...addresses], grouped, broken };
}

/** Адреса из заголовка. Почта, написанная в имени отправителя, адресом не считается. */
export const mailAddresses = (value: string): string[] => parseAddresses(value).addresses;

/** Отправитель: ровно один заголовок «From» с ровно одним адресом, иначе письмо не берётся. */
function senderAddress(payload: GmailPart | undefined): string | null {
  const values = (payload?.headers ?? []).filter((item) => item.name.toLowerCase() === "from");
  if (values.length !== 1) return null;
  const { addresses, grouped } = parseAddresses(values[0].value);
  return !grouped && addresses.length === 1 ? addresses[0] : null;
}

/** Все адреса письма: по ним решается, партнёрское ли оно. */
export const messageAddresses = (message: GmailMessage): string[] =>
  [...new Set(["from", "to", "cc", "bcc"].flatMap((name) => mailAddresses(header(message.payload, name))))];

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", mdash: "—",
  ndash: "–", laquo: "«", raquo: "»", hellip: "…" };

/** Комментарии HTML за один проход: незакрытый комментарий остаётся текстом. */
function withoutComments(html: string): string {
  let out = "", from = 0;
  for (;;) {
    const start = html.indexOf("<!--", from);
    const end = start < 0 ? -1 : html.indexOf("-->", start + 4);
    if (end < 0) return out + html.slice(from);
    out += `${html.slice(from, start)} `;
    from = end + 3;
  }
}

/** Убирает элементы вместе с содержимым за один проход. `keepUnclosed`: незакрытый элемент остаётся в тексте. */
function withoutElements(html: string, names: string, keepUnclosed: boolean): string {
  let out = "", from = 0, opened = 0, depth = 0;
  for (const match of html.matchAll(new RegExp(`<(/?)(?:${names})\\b[^<>]*>`, "giu"))) {
    if (!match[1]) {
      if (depth === 0) { out += `${html.slice(from, match.index)} `; opened = match.index; }
      depth += 1;
    } else if (depth > 0) {
      depth -= 1;
      if (depth === 0) from = match.index + match[0].length;
    }
  }
  if (depth === 0) return out + html.slice(from);
  return keepUnclosed ? out + html.slice(opened) : out;
}

export function htmlToText(html: string): string {
  return withoutElements(withoutComments(html), "style|script|head|title", true)
    .replace(/<(?:br|\/p|\/div|\/tr|\/h[1-6]|\/li|\/table)\b[^<>]*>/giu, "\n")
    .replace(/<li\b[^<>]*>/giu, "- ")
    .replace(/<[^<>]*>/gu, "")
    .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{1,10});/giu, (all, name: string) => {
      if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? all;
      const code = name[1].toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    })
    .replace(/[^\S\n]+/gu, " ").replace(/ ?\n ?/gu, "\n").replace(/\n{3,}/gu, "\n\n").trim();
}

/** Всё ниже этих строк — чужой текст (пересылка и ответы Outlook пишут историю без «>»). */
const HISTORY_BELOW = [
  /^[ \t]*-{2,}[ \t]*(?:original message|forwarded message|исходное сообщение|пересылаемое сообщение)[ \t]*-{2,}/imu,
  /^_{10,}[ \t]*$/mu,
  /^(?:from|от):[ \t].+\n(?:.+\n){0,3}?(?:sent|date|to|отправлено|дата|кому):\s/imu,
];
const WROTE = /(?:^|\s)(?:wrote|пишет|написала?)[ \t]{0,3}:[ \t]*$/iu;
const QUOTED = /^[ \t]*>/u;

/** Что человек написал сам: без цитат и пересланной истории. Только по этому тексту понимаем «не пишите». */
export function ownWords(body: string): string {
  const cut = Math.min(body.length, ...HISTORY_BELOW.map((pattern) => body.search(pattern)).filter((index) => index >= 0));
  const lines = body.slice(0, cut).split("\n");
  const following: string[] = new Array<string>(lines.length);
  for (let index = lines.length - 1, next = ""; index >= 0; index -= 1) {
    following[index] = next;
    if (lines[index].trim()) next = lines[index];
  }
  const own: string[] = [];
  for (const [index, line] of lines.entries()) {
    if (QUOTED.test(line)) continue;
    if (line.length <= 300 && WROTE.test(line)) {
      // Ответ под цитатой («>») оставляем; цитата без «>» — дальше чужой текст.
      if (following[index] && !QUOTED.test(following[index])) break;
      continue;
    }
    own.push(line);
  }
  return own.join("\n").trim();
}

function collect(part: GmailPart | undefined, into: { plain: GmailPart[]; html: GmailPart[]; files: string[] }) {
  if (!part) return into;
  if (part.filename) into.files.push(part.filename);
  else if (part.mimeType === "text/plain") into.plain.push(part);
  else if (part.mimeType === "text/html") into.html.push(part);
  for (const child of part.parts ?? []) collect(child, into);
  return into;
}

type LoadPart = (attachmentId: string) => Promise<string>;

async function partText(part: GmailPart, load: LoadPart): Promise<string> {
  const data = part.body?.data ?? (part.body?.attachmentId ? await load(part.body.attachmentId) : "");
  const charset = /charset\s*=\s*"?([\w.:-]+)/iu.exec(header(part, "content-type"))?.[1] ?? "utf-8";
  return decodeBytes(Buffer.from(data, "base64url"), charset).slice(0, TEXT_LIMIT).replace(/\r\n?/gu, "\n");
}

const texts = async (parts: readonly GmailPart[], load: LoadPart) =>
  (await Promise.all(parts.map((part) => partText(part, load)))).join("\n\n").trim();

/** Рассылки и автоответы: хранятся, но этап, напоминания и «Ждут вас» не двигают. */
function isBulk(payload: GmailPart | undefined, from: string): boolean {
  return Boolean(header(payload, "list-unsubscribe") || header(payload, "list-id"))
    || /^(?:bulk|list|junk)$/iu.test(header(payload, "precedence").trim())
    || /^auto-/iu.test(header(payload, "auto-submitted").trim())
    || /^(?:no-?reply|do-?not-?reply|mailer-daemon|postmaster)@/u.test(from);
}

/** `null` — черновик, спам, корзина или письмо без отправителя и времени. */
export async function gmailLetter(message: GmailMessage, load: LoadPart): Promise<GmailLetter | null> {
  const labels = message.labelIds ?? [];
  const payload = message.payload;
  const from = senderAddress(payload);
  const time = new Date(Number(message.internalDate));
  if (labels.some((label) => SKIPPED_LABELS.includes(label)) || !from || Number.isNaN(time.getTime())) return null;
  const found = collect(payload, { plain: [], html: [], files: [] });
  const plain = await texts(found.plain, load);
  const html = plain ? "" : await texts(found.html, load);
  const body = plain || htmlToText(html);
  const own = ownWords(plain || htmlToText(withoutElements(html, "blockquote", false)));
  const shown = (name: string) => decodeHeader(header(payload, name).slice(0, HEADER_LIMIT)).replace(/\s+/gu, " ").trim();
  const attempt = header(payload, ATTEMPT_HEADER).trim().toLowerCase();
  return {
    gmailId: message.id,
    threadId: message.threadId,
    messageId: clip(header(payload, "message-id").trim(), 998) || null,
    at: time.toISOString(),
    from,
    to: mailAddresses(header(payload, "to")),
    cc: mailAddresses(header(payload, "cc")),
    bcc: mailAddresses(header(payload, "bcc")),
    subject: clip(maskSecrets(shown("subject")), 500),
    body: clip(maskSecrets(body), 30_000),
    ownText: clip(maskSecrets(own), 30_000),
    sender: clip(shown("from"), 500),
    recipients: clip([shown("to"), shown("cc")].filter(Boolean).join(", "), 5_000),
    attachments: found.files.slice(0, 50).map((name) => clip(decodeHeader(name), 300)).filter(Boolean),
    sent: labels.includes("SENT"),
    bulk: isBulk(payload, from),
    attempt: UUID.test(attempt) ? attempt : null,
  };
}

const encodeWords = (value: string): string => {
  if (/^[\x20-\x7e]*$/u.test(value)) return value;
  const words: string[] = [];
  let word = "";
  for (const char of value) {
    if (Buffer.byteLength(word + char) > 45) { words.push(word); word = ""; }
    word += char;
  }
  return [...words, word].map((part) => `=?UTF-8?B?${Buffer.from(part).toString("base64")}?=`).join("\r\n ");
};

/** Письмо партнёру в формате Gmail `raw`. Переносы строк в заголовках запрещены. */
export function gmailRawMessage(input: Readonly<{
  from: string; to: string; subject: string; body: string; inReplyTo: string | null; attempt: string;
}>): string {
  if (!EMAIL.test(input.from) || !EMAIL.test(input.to) || !UUID.test(input.attempt)
    || /[\r\n\0]/u.test(input.inReplyTo ?? "")) {
    throw new Error("gmail_invalid_header");
  }
  const headers = [
    `From: ${input.from}`, `To: ${input.to}`, `Subject: ${encodeWords(input.subject.replace(/[\r\n\0]+/gu, " "))}`,
    `X-EVO-Attempt: ${input.attempt}`,
    ...(input.inReplyTo ? [`In-Reply-To: ${input.inReplyTo}`, `References: ${input.inReplyTo}`] : []),
    "MIME-Version: 1.0", "Content-Type: text/plain; charset=\"UTF-8\"", "Content-Transfer-Encoding: base64",
  ];
  const body = Buffer.from(input.body.replace(/\r\n?|\n/gu, "\r\n")).toString("base64").replace(/.{76}/gu, "$&\r\n");
  return Buffer.from(`${headers.join("\r\n")}\r\n\r\n${body}`).toString("base64url");
}
