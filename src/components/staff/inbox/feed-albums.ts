/**
 * Пакет фото в чате как один альбом (решение владельца 01.01.2027). Только показ: тексты сообщений, отправка и то, что
 * получает клиент, не меняются. Чистая функция над готовой лентой, без React.
 */
import type { V3InboxMessageMedia } from "../../../lib/v3/inbox-media.ts";
import { parseQuickReplyFileCaption } from "../../../lib/v3/quick-replies.ts";
import type { InboxChatMessage, OutgoingBubble } from "../../../lib/v3/whatsapp-chat.ts";
import type { FeedEntry } from "./feed-entries.ts";

/** Соседние файлы одного пакета уходят чаще, чем раз в минуту. */
const ALBUM_GAP_MS = 60_000;

/** Один файл альбома: либо сообщение ленты (с вложением или ещё без него), либо отправка, ещё не ставшая сообщением. */
export type AlbumFile = Readonly<{
  id: string;
  kind: "photo" | "video" | "document";
  /** Имя из подписи отправленного файла; на экране только у документов. */
  name: string | null;
  at: string;
  media: V3InboxMessageMedia | null;
  message: InboxChatMessage | null;
  bubble: OutgoingBubble | null;
}>;

export type AlbumEntry = Readonly<{ kind: "album"; key: string; pack: string | null; files: readonly AlbumFile[] }>;

type Part = Readonly<{ files: readonly AlbumFile[]; pack: string | null; sender: string; at: string }>;

function messagePart(message: InboxChatMessage): Part | null {
  if (message.inbound || (message.origin !== "crm" && message.origin !== "autoreply")) return null;
  const caption = parseQuickReplyFileCaption(message.body);
  if (!caption) return null;
  const sender = message.origin !== "crm" ? message.origin : message.senderIsViewer ? "me" : `crm:${message.senderName}`;
  const file = (media: V3InboxMessageMedia | null, index: number): AlbumFile =>
    Object.freeze({ id: `m:${message.id}:${index}`, kind: caption.kind, name: caption.name, at: message.createdAt, media, message, bubble: null });
  const files = message.media.length === 0 ? [file(null, 0)] : message.media.map(file);
  return { files, pack: caption.pack, sender, at: message.createdAt };
}

function bubblePart(bubble: OutgoingBubble): Part | null {
  // Без пометки «это файл» отправка — обычный текст, какими бы знаками он ни начинался: набранное в альбом не прячется.
  // Чужую, пока она уходит, берём по подписи — действий с текстом у неё нет. Неподготовленный файл («file_unavailable»)
  // остаётся отдельным пузырём: там нужно имя, чтобы выбрать его заново.
  const inTransit = bubble.state === "sending" || bubble.state === "queued";
  const knownFile = bubble.isFile || (bubble.localRequestId === null && inTransit);
  const caption = !knownFile || bubble.failureCode === "file_unavailable" ? null : parseQuickReplyFileCaption(bubble.text);
  if (!caption) return null;
  const sender = bubble.autoreply ? "autoreply" : bubble.authorIsViewer ? "me" : `crm:${bubble.authorName}`;
  const file = Object.freeze({ id: `o:${bubble.key}`, kind: caption.kind, name: caption.name, at: bubble.at, media: null, message: null, bubble });
  return { files: [file], pack: caption.pack, sender, at: bubble.at };
}

/** Один пакет: подписи называют его одинаково; файл, чьё имя начинается с названия, подпись называет без него (506). */
function samePack(open: Readonly<{ pack: string | null; files: readonly AlbumFile[] }>, part: Part): boolean {
  if (open.pack !== null && part.pack !== null) return open.pack === part.pack;
  const named = open.pack ?? part.pack;
  if (named === null) return true;
  // Названия нет либо у открытого альбома, либо у новой части: проверяются все имена безымянной стороны.
  const unnamed = open.pack === null ? open.files : part.files;
  return unnamed.every((file) => file.name?.toLowerCase().startsWith(named.toLowerCase()));
}

/**
 * Соседние исходящие файлы одного пакета одного автора (меньше минуты между ними, ничего между ними) собираются в одну
 * запись ленты. Ключ альбома — день и порядковый номер: он не меняется, пока файлы из очереди становятся сообщениями.
 */
export function groupAlbums(entries: readonly FeedEntry[]): readonly (FeedEntry | AlbumEntry)[] {
  const result: (FeedEntry | AlbumEntry)[] = [];
  let open: { key: string; pack: string | null; sender: string; at: string; files: AlbumFile[] } | null = null;
  let day = "";
  let count = 0;
  const close = () => {
    if (open) result.push(Object.freeze({ kind: "album" as const, key: open.key, pack: open.pack, files: Object.freeze(open.files) }));
    open = null;
  };
  for (const entry of entries) {
    const part = entry.kind === "message" ? messagePart(entry.message) : entry.kind === "outgoing" ? bubblePart(entry.bubble) : null;
    if (!part) {
      close();
      if (entry.kind === "day") { day = entry.key; count = 0; }
      result.push(entry);
      continue;
    }
    const joins = open !== null && open.sender === part.sender && samePack(open, part)
      && Date.parse(part.at) - Date.parse(open.at) < ALBUM_GAP_MS;
    if (!joins) {
      close();
      count += 1;
      open = { key: `a:${day}:${count}`, pack: part.pack, sender: part.sender, at: part.at, files: [] };
    }
    open!.files.push(...part.files);
    open!.pack ??= part.pack;
    // Файл из очереди помнит время нажатия — оно раньше уже отправленных, и пауза считается от самого позднего.
    if (Date.parse(part.at) > Date.parse(open!.at)) open!.at = part.at;
  }
  close();
  return result;
}
