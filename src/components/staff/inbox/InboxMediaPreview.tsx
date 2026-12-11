import { InboxMediaViewer } from "./InboxMediaViewer";
import { InboxVoicePlayer } from "./InboxVoicePlayer";
import type { V3InboxMessageMedia } from "@/lib/v3/inbox-media";
import { v3InboxMediaPreviewKind, v3InboxMediaTitle } from "@/lib/v3/inbox-media-view";

/**
 * Готовое вложение прямо в чате: фото миниатюрой (нажатие открывает окно просмотра), голосовое в своём плеере со скоростью 1,5×/2×, видео с родными кнопками.
 * Адрес один и тот же маршрут `/api/v3/communication-media/<id>`: он проверяет право читать чат и отдаёт короткую подписанную ссылку.
 * Файлы (документы, PDF) — строка с «Открыть» (окно просмотра) и «Скачать» в `InboxMessageMedia`.
 */
export function InboxMediaPreview({ item }: Readonly<{ item: V3InboxMessageMedia }>) {
  const kind = v3InboxMediaPreviewKind(item);
  if (kind === "file" || item.previewHref === null) return null;
  const name = v3InboxMediaTitle(item).text;
  if (kind === "image") {
    return (
      <InboxMediaViewer kind="image" href={item.previewHref} downloadHref={item.downloadHref} title={name}>
        <button
          type="button"
          aria-label="Открыть фото целиком"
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
        </button>
      </InboxMediaViewer>
    );
  }
  if (kind === "audio") {
    return <InboxVoicePlayer src={item.previewHref} />;
  }
  return (
    <video
      controls
      preload="metadata"
      src={item.previewHref}
      aria-label="Видео"
      className="mt-1 max-h-72 w-full max-w-full rounded-ctl border border-border bg-surface-2"
    />
  );
}
