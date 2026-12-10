// Чистые помощники показа вложений чата. Отдельный файл без `server-only`: их зовут клиентские компоненты ленты
// (`InboxChat`, `InboxMediaPreview`), а `inbox-media.ts` остаётся только серверным.

export type V3InboxMediaPreviewKind = "image" | "audio" | "video" | "file";

/** Как показывать готовое вложение: по типу файла, который проверил сервер (фото, голосовое, видео), иначе файлом. */
export function v3InboxMediaPreviewKind(media: Readonly<{ state: "available" | "processing" | "unavailable"; mimeType: string | null }>): V3InboxMediaPreviewKind {
  if (media.state !== "available" || media.mimeType === null) return "file";
  if (media.mimeType.startsWith("image/")) return "image";
  if (media.mimeType.startsWith("audio/")) return "audio";
  if (media.mimeType === "video/mp4") return "video";
  return "file";
}

// Метка вложения в тексте сообщения Wazzup (миграция 325, wazzup_message_content): «📎 Фото — откройте в WhatsApp продаж».
const WAZZUP_MEDIA_PLACEHOLDER = /^📎 [^\n]* — откройте в WhatsApp продаж\n?/u;

/** Текст сообщения без метки-заглушки, когда рядом показано само вложение; подпись клиента остаётся. */
export function v3InboxCaptionWithoutPlaceholder(body: string, hasMedia: boolean): string {
  return hasMedia ? body.replace(WAZZUP_MEDIA_PLACEHOLDER, "").trim() : body;
}
