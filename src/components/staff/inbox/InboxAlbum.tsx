"use client";

import { useRef, useState, type ReactNode } from "react";

import { shortPersonName } from "@/components/staff/queue/person-name";
import type { V3InboxMediaAttachmentContext } from "@/lib/v3/inbox-media";
import { AUTOREPLY_LABEL, chatTime, originWord, originWordFull, speakerPrefix, type OutgoingBubble } from "@/lib/v3/whatsapp-chat";

import { albumAck, albumFileState, albumFileWord, albumNote } from "./album-state";
import type { AlbumEntry, AlbumFile } from "./feed-albums";
import { InboxAlbumViewer, albumOpenable } from "./InboxAlbumViewer";
import { AlbumDocument, AlbumTile } from "./InboxAlbumItem";
import { MediaAttachmentForm } from "./InboxMessageMedia";
import { MessageAck } from "./MessageAck";
import { useAlbumClock } from "./useAlbumClock";

/** Кто отправил и когда — как у обычного пузыря, одна на весь альбом. */
function AlbumMeta({ files }: Readonly<{ files: readonly AlbumFile[] }>) {
  const first = files[0];
  const last = files[files.length - 1];
  const bubble = first.bubble;
  const origin = first.message ? originWord(first.message)
    : bubble?.autoreply ? AUTOREPLY_LABEL : bubble?.authorIsViewer ? "вы" : shortPersonName(bubble?.authorName ?? "сотрудник");
  return (
    <span className="ms-auto inline-flex shrink-0 items-center gap-1.5">
      {origin ? <span title={first.message ? originWordFull(first.message) ?? undefined : undefined}>{origin}</span> : null}
      <time dateTime={last.at} className="tabular-nums">{chatTime(last.at)}</time>
      <MessageAck ack={albumAck(files)} />
    </span>
  );
}

/**
 * Файлы одного пакета одним пузырём: фото и видео сеткой, PDF карточками, под ними одна строка. Неушедшее не прячется:
 * плитка помечена, а его состояние и действия стоят под сеткой.
 */
export function InboxAlbum({ album, attachmentContext, readAt, busy, renderStatus }: Readonly<{
  album: AlbumEntry;
  attachmentContext: V3InboxMediaAttachmentContext | null;
  readAt: string;
  /** Чат сейчас отправляет: посреди отправки не перечитываем. */
  busy: boolean;
  /** Строка состояния неушедшей отправки с «Повторить» и «Проверить» — та же, что у текста. */
  renderStatus: (bubble: OutgoingBubble) => ReactNode;
}>) {
  const { files } = album;
  const now = useAlbumClock(files, readAt, busy);
  const [shown, setShown] = useState<{ id: string; open: boolean }>({ id: "", open: false });
  const opener = useRef<HTMLElement | null>(null);

  // Номер — среди своих: фото и видео считаются по сетке, документы отдельно.
  const items = files.map((file) => {
    const group = files.filter((other) => (other.kind === "document") === (file.kind === "document"));
    return {
      file,
      state: albumFileState(file, now),
      label: `${albumFileWord(file)} ${group.indexOf(file) + 1} из ${group.length}`,
      onOpen: albumOpenable(file) ? (node: HTMLElement) => { opener.current = node; setShown({ id: file.id, open: true }); } : null,
    };
  });
  const pictures = items.filter((item) => item.file.kind !== "document");
  const documents = items.filter((item) => item.file.kind === "document");
  const columns = pictures.length === 1 ? "grid-cols-1" : pictures.length === 2 || pictures.length === 4 ? "grid-cols-[repeat(2,7.5rem)]" : "grid-cols-[repeat(3,7.5rem)]";
  const note = albumNote(files, album.pack, now);
  const sending = items.some((item) => item.state === "sending");
  const undelivered = items.filter((item) => item.state === "undelivered");
  // Подпись файла в поле ответа не возвращается, даже если этот браузер не отправлял его сам: это не набранный текст.
  const waiting = files.flatMap((file, index) => (file.bubble && !["sending", "sent"].includes(file.bubble.state)
    ? [{ bubble: { ...file.bubble, isFile: true }, label: items[index].label, short: items[index].label.replace(/ из \d+$/u, "") }] : []));
  const first = files[0];

  return (
    <li className="flex justify-end" data-testid="v3-inbox-album" data-direction="outbound">
      <div className="w-fit min-w-0 max-w-[min(36rem,85%)] rounded-ctl bg-accent-weak p-1.5">
        <span className="sr-only">{first.message ? speakerPrefix(first.message) : "Из CRM:"} {album.pack ? `пакет ${album.pack}, ` : ""}файлов: {files.length}</span>
        {pictures.length ? (
          <ul className={`grid w-fit gap-1 ${columns}`} aria-label="Фото и видео">
            {pictures.map((item) => <li key={item.file.id}><AlbumTile {...item} single={pictures.length === 1} /></li>)}
          </ul>
        ) : null}
        {documents.length ? (
          <ul className={`flex flex-col gap-1 ${pictures.length ? "mt-1" : ""}`} aria-label="Документы">
            {documents.map((item) => {
              const media = item.file.media;
              const requestId = media?.mediaId ? attachmentContext?.requestIdsByMediaId[media.mediaId] ?? null : null;
              return (
                <li key={item.file.id}>
                  <AlbumDocument {...item} />
                  {media && attachmentContext && requestId ? <MediaAttachmentForm key={requestId} media={media} context={attachmentContext} requestId={requestId} /> : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        {/* w-0 min-w-full: строка не раздвигает пузырь шире сетки, и его высота не меняется, когда фото приходят. */}
        <div className="mt-1 flex w-0 min-w-full items-center gap-3 px-1.5 t-meta text-fg-3">
          {note ? <p className={`min-w-0 text-fg-2 ${sending ? "truncate" : ""}`} title={note}>{note}</p> : null}
          <AlbumMeta files={files} />
        </div>
        {undelivered.length ? (
          <p className="w-0 min-w-full px-1.5 text-end t-body-compact text-danger">Не доставлено: {undelivered.map((item) => item.label.replace(/ из \d+$/u, "").toLowerCase()).join(", ")}</p>
        ) : null}
        {waiting.map(({ bubble, label, short }) => (
          <div key={bubble.key} role="group" aria-label={label} className="flex w-0 min-w-full items-center gap-2 px-1.5">
            <span className="mt-1.5 shrink-0 t-meta text-fg-2">{short}</span>
            <div className="min-w-0 flex-1">{renderStatus(bubble)}</div>
          </div>
        ))}
        <InboxAlbumViewer items={items} shown={shown} onShow={setShown} opener={opener} attachmentContext={attachmentContext} />
      </div>
    </li>
  );
}
