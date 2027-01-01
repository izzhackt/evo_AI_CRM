"use client";

import { FileText } from "lucide-react";

import { InboxMediaViewer } from "@/components/staff/inbox/InboxMediaViewer";
import { InboxVoicePlayer } from "@/components/staff/inbox/InboxVoicePlayer";
import type { TeamChatAttachment } from "@/lib/platform-team-chat";
import { teamChatAttachmentHref } from "@/lib/team-chat-attachment-client";
import { formatTeamChatFileSize } from "@/lib/team-chat-attachment-limits";
import { formatVoiceClock } from "@/lib/voice-recorder-state";
import styles from "./team-chat.module.css";

const focusCls = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Вложения сообщения «Командного чата». Фото и PDF открываются в том же окне просмотра, что в «WhatsApp»; голосовое играет
 * тем же плеером (1× / 1,5× / 2×); остальные файлы — «Скачать». Адрес один: `/api/v3/team-chat-attachments/<id>`, маршрут
 * проверяет доступ к каналу и отдаёт короткую подписанную ссылку.
 */
export function TeamChatAttachments({ attachments, seenId }: Readonly<{
  attachments: readonly TeamChatAttachment[];
  /** Метка «увидено» (`useTeamChatSeen`) для сообщения без текста: у сообщения с текстом её несёт текст. */
  seenId?: string;
}>) {
  return <ul className={styles.attachments} aria-label="Вложения" data-chat-body={seenId}>
    {attachments.map((item) => {
      const href = teamChatAttachmentHref(item.id);
      const downloadHref = teamChatAttachmentHref(item.id, true);
      return <li key={item.id} className={styles.attachment} data-attachment-kind={item.kind}>
        {item.kind === "image" ? <InboxMediaViewer kind="image" href={href} downloadHref={downloadHref} title={item.fileName}>
          <button type="button" aria-label={`Открыть фото ${item.fileName}`} className={`${styles.photoButton} ${focusCls}`}>
            {/* Подписанный адрес живёт секунды: оптимизатор картинок здесь не нужен. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={href} alt={item.fileName} loading="lazy" decoding="async" className={styles.photo} />
          </button>
        </InboxMediaViewer> : item.kind === "voice" ? <>
          <span className={styles.srOnly}>Голосовое сообщение{item.durationMs ? `, ${formatVoiceClock(item.durationMs)}` : ""}</span>
          <InboxVoicePlayer src={href} />
        </> : <div className={styles.fileRow}>
          <FileText size={22} aria-hidden="true" className={styles.fileIcon} />
          <span className={styles.fileCopy}>
            <span className={styles.fileName} title={item.fileName}>{item.fileName}</span>
            <span className={`t-meta ${styles.muted}`}>{formatTeamChatFileSize(item.byteSize)}</span>
          </span>
          {item.kind === "pdf" ? <InboxMediaViewer kind="pdf" href={href} downloadHref={downloadHref} title={item.fileName}>
            <button type="button" className={styles.textButton} aria-label={`Открыть ${item.fileName}`}>Открыть</button>
          </InboxMediaViewer> : null}
          <a className={styles.textButton} href={downloadHref} aria-label={`Скачать ${item.fileName}`}>Скачать</a>
        </div>}
      </li>;
    })}
  </ul>;
}
