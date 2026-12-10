import type { V3InboxMessageMedia } from "@/lib/v3/inbox-media";
import { v3InboxMediaPreviewKind } from "@/lib/v3/inbox-media-view";

/**
 * Готовое вложение прямо в чате: фото миниатюрой (нажатие открывает целиком), голосовое и видео с родными кнопками браузера.
 * Адрес один и тот же маршрут `/api/v3/communication-media/<id>`: он проверяет право читать чат и отдаёт короткую подписанную ссылку.
 * Файлы (документы, PDF) остаются строкой с «Открыть» и «Скачать» в `InboxMessageMedia`.
 */
export function InboxMediaPreview({ item }: Readonly<{ item: V3InboxMessageMedia }>) {
  const kind = v3InboxMediaPreviewKind(item);
  if (kind === "file" || item.previewHref === null) return null;
  const name = item.fileName ?? item.kindLabel;
  if (kind === "image") {
    return (
      <a
        href={item.previewHref}
        target="_blank"
        rel="noreferrer"
        aria-label={`Открыть фото ${name} целиком`}
        className="mt-1 block w-fit max-w-full rounded-ctl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        {/* Подписанный адрес живёт секунды: next/image с кэшем оптимизации здесь не нужен. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={item.previewHref}
          alt={name}
          loading="lazy"
          decoding="async"
          className="max-h-64 w-auto max-w-full rounded-ctl border border-border object-contain"
        />
      </a>
    );
  }
  if (kind === "audio") {
    return (
      <audio controls preload="none" src={item.previewHref} aria-label={`Голосовое сообщение ${name}`} className="mt-1 h-11 w-full min-w-48 max-w-full" />
    );
  }
  return (
    <video
      controls
      preload="metadata"
      src={item.previewHref}
      aria-label={`Видео ${name}`}
      className="mt-1 max-h-72 w-full max-w-full rounded-ctl border border-border bg-surface-2"
    />
  );
}
