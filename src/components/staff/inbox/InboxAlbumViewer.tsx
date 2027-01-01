"use client";

import type { RefObject } from "react";

import type { V3InboxMediaAttachmentContext } from "@/lib/v3/inbox-media";
import { v3InboxMediaViewerKind } from "@/lib/v3/inbox-media-view";

import type { AlbumFile } from "./feed-albums";
import { InboxMediaViewer } from "./InboxMediaViewer";
import { MediaAttachmentForm } from "./InboxMessageMedia";

/** Можно ли открыть файл альбома: вложение готово, и это фото, PDF или видео. */
export function albumOpenable(file: AlbumFile): boolean {
  const media = file.media;
  if (!media || media.state !== "available" || !media.previewHref) return false;
  return v3InboxMediaViewerKind(media) !== null || media.mimeType === "video/mp4";
}

/** Одно окно на альбом: «предыдущий» и «следующий» по готовым файлам, «Скачать», размер и «В дело студента». */
export function InboxAlbumViewer({ items, shown, onShow, opener, attachmentContext }: Readonly<{
  items: readonly Readonly<{ file: AlbumFile; label: string }>[];
  /** Какой файл показывать; `open` отдельно, чтобы окно закрывалось с тем же файлом внутри. */
  shown: Readonly<{ id: string; open: boolean }>;
  onShow: (next: { id: string; open: boolean }) => void;
  /** Плитка, открывшая окно: на неё вернётся фокус. */
  opener: RefObject<HTMLElement | null>;
  attachmentContext: V3InboxMediaAttachmentContext | null;
}>) {
  const openable = items.filter((item) => albumOpenable(item.file));
  const index = openable.findIndex((item) => item.file.id === shown.id);
  const current = openable[index];
  const media = current?.file.media;
  if (!current || !media?.previewHref) return null;

  const step = (to: number) => (openable[to] ? () => onShow({ id: openable[to].file.id, open: true }) : null);
  const requestId = media.mediaId ? attachmentContext?.requestIdsByMediaId[media.mediaId] ?? null : null;
  const kind = media.mimeType === "video/mp4" ? "video" : v3InboxMediaViewerKind(media) ?? "image";

  return (
    <InboxMediaViewer
      open={shown.open}
      onOpenChange={(open) => onShow({ id: shown.id, open })}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        opener.current?.focus();
      }}
      kind={kind}
      href={media.previewHref}
      downloadHref={media.downloadHref}
      title={current.file.kind === "document" ? current.file.name ?? media.fileName ?? current.label : current.label}
      detail={media.fileSizeLabel}
      steps={openable.length > 1 ? { previous: step(index - 1), next: step(index + 1) } : null}
      footer={attachmentContext && requestId && media.attachable
        ? <MediaAttachmentForm key={requestId} media={media} context={attachmentContext} requestId={requestId} />
        : null}
    />
  );
}
