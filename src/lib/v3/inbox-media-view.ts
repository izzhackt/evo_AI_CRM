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

/** Что браузер может показать в окне просмотра: PDF и фото. Word и Excel он не открывает — им остаётся «Скачать», без показной «подсмотреть». */
export function v3InboxMediaViewerKind(media: Readonly<{ state: "available" | "processing" | "unavailable"; mimeType: string | null }>): "pdf" | "image" | null {
  if (media.state !== "available" || media.mimeType === null) return null;
  if (media.mimeType === "application/pdf") return "pdf";
  return media.mimeType.startsWith("image/") ? "image" : null;
}

/**
 * Как назвать вложение на экране и для скринридера. Фото, голосовое и видео показаны прямо в чате: имя файла у них служебное
 * (Wazzup и WhatsApp называют их вида «6bbfa566-….jpg»), поэтому их называет вид. Имя файла остаётся у документов.
 */
export function v3InboxMediaTitle(media: Readonly<{
  state: "available" | "processing" | "unavailable";
  mimeType: string | null;
  fileName: string | null;
  kindLabel: string;
}>): Readonly<{ text: string; showFileName: boolean }> {
  const showFileName = v3InboxMediaPreviewKind(media) === "file";
  return { text: (showFileName ? media.fileName : null) ?? media.kindLabel, showFileName };
}

// Метка вложения в тексте сообщения Wazzup (миграция 325, wazzup_message_content): «📎 Фото — откройте в WhatsApp продаж»,
// в чате Instagram — «откройте в Instagram» (472).
const WAZZUP_MEDIA_PLACEHOLDER = /^📎 [^\n]* — откройте в (?:WhatsApp продаж|Instagram)\n?/u;

/** Текст сообщения без метки-заглушки, когда рядом показано само вложение; подпись клиента остаётся. */
export function v3InboxCaptionWithoutPlaceholder(body: string, hasMedia: boolean): string {
  return hasMedia ? body.replace(WAZZUP_MEDIA_PLACEHOLDER, "").trim() : body;
}
