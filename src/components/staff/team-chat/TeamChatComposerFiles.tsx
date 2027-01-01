"use client";

import { Paperclip, X } from "lucide-react";
import { useRef, useState, type ChangeEvent } from "react";

import { VoiceRecorder, type RecordedVoice } from "@/components/staff/chat-shared/VoiceRecorder";
import type { TeamChatAttachment, TeamChatChannelKey } from "@/lib/platform-team-chat";
import { TEAM_CHAT_ATTACHMENTS_PER_MESSAGE, TEAM_CHAT_ATTACHMENT_ACCEPT, formatTeamChatFileSize } from "@/lib/team-chat-attachment-limits";
import { uploadTeamChatAttachment } from "@/lib/team-chat-attachment-client";
import { formatVoiceClock } from "@/lib/voice-recorder-state";
import styles from "./team-chat.module.css";

export type StagedUpload = Readonly<{ key: string; name: string; state: "uploading" | "failed"; message: string | null; retryable: boolean; file: File; voiceMs: number | null }>;

/** Загрузка вложений нового сообщения: свой список «загружается / не загрузилось»; готовые вложения кладёт в черновик `onUploaded`. */
export function useTeamChatUploads({ channel, count, onUploaded, onVoiceUploaded }: Readonly<{
  channel: TeamChatChannelKey; count: number; onUploaded: (attachment: TeamChatAttachment) => void; onVoiceUploaded: () => void;
}>) {
  const [uploads, setUploads] = useState<readonly StagedUpload[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const patch = (key: string, change: Partial<StagedUpload> | null) =>
    setUploads((list) => change === null ? list.filter((item) => item.key !== key) : list.map((item) => item.key === key ? { ...item, ...change } : item));
  async function run(item: StagedUpload, voice: boolean) {
    const result = await uploadTeamChatAttachment({ channel, requestId: item.key, file: item.file, voice, durationMs: item.voiceMs });
    if (result.ok) { patch(item.key, null); onUploaded(result.attachment); if (voice) onVoiceUploaded(); }
    else patch(item.key, { state: "failed", message: result.message, retryable: result.retryable });
  }
  function add(files: readonly File[], voice?: RecordedVoice) {
    setNotice(null);
    const room = TEAM_CHAT_ATTACHMENTS_PER_MESSAGE - count - uploads.length;
    if (room < files.length) setNotice(`К сообщению можно добавить не больше ${TEAM_CHAT_ATTACHMENTS_PER_MESSAGE} файлов.`);
    for (const file of files.slice(0, Math.max(0, room))) {
      const item: StagedUpload = { key: crypto.randomUUID(), name: file.name, state: "uploading", message: null, retryable: false, file, voiceMs: voice?.durationMs ?? null };
      setUploads((list) => [...list, item]);
      void run(item, voice !== undefined);
    }
  }
  return {
    uploads, notice, add, uploading: uploads.some((item) => item.state === "uploading"),
    retry: (key: string) => { const item = uploads.find((entry) => entry.key === key); if (item) { patch(key, { state: "uploading", message: null }); void run({ ...item, state: "uploading" }, item.voiceMs !== null); } },
    dismiss: (key: string) => patch(key, null),
  };
}

/** Что уже добавлено к новому сообщению и что загружается; у каждого есть «Убрать». */
export function TeamChatStagedFiles({ attachments, uploads, locked, onRemove, onRetry, onDismiss }: Readonly<{
  attachments: readonly TeamChatAttachment[]; uploads: readonly StagedUpload[]; locked: boolean;
  onRemove: (id: string) => void; onRetry: (key: string) => void; onDismiss: (key: string) => void;
}>) {
  if (!attachments.length && !uploads.length) return null;
  return <ul className={styles.staged} aria-label="Добавлено к сообщению">
    {attachments.map((item) => <li key={item.id} className={styles.stagedItem}>
      <span title={item.fileName}>{item.kind === "voice" ? `Голосовое ${formatVoiceClock(item.durationMs ?? 0)}` : item.fileName}</span>
      <span className={`t-meta ${styles.muted}`}>{formatTeamChatFileSize(item.byteSize)}</span>
      <button type="button" className={styles.iconButton} disabled={locked} aria-label={`Убрать ${item.fileName}`} onClick={() => onRemove(item.id)}><X size={18} aria-hidden="true" /></button>
    </li>)}
    {uploads.map((item) => <li key={item.key} className={styles.stagedItem} data-state={item.state}>
      <span title={item.name}>{item.name}</span>
      <span className={item.state === "failed" ? styles.stagedProblem : styles.muted} role={item.state === "failed" ? "alert" : "status"}>
        {item.state === "failed" ? item.message : "Загружается…"}
      </span>
      {item.state === "failed" && item.retryable ? <button type="button" className={styles.textButton} onClick={() => onRetry(item.key)}>Повторить</button> : null}
      <button type="button" className={styles.iconButton} disabled={item.state === "uploading"} aria-label={`Убрать ${item.name}`} onClick={() => onDismiss(item.key)}><X size={18} aria-hidden="true" /></button>
    </li>)}
  </ul>;
}

/** Скрепка (выбор файлов) и микрофон. Скрепка стоит слева в строке ввода, микрофон — перед «Отправить». */
export function TeamChatAttachButton({ disabled, onFiles }: Readonly<{ disabled: boolean; onFiles: (files: File[]) => void }>) {
  const input = useRef<HTMLInputElement>(null);
  function onChange(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length) onFiles(files);
  }
  return <>
    <input ref={input} type="file" multiple hidden tabIndex={-1} accept={TEAM_CHAT_ATTACHMENT_ACCEPT} onChange={onChange} aria-hidden="true" />
    <button type="button" className={styles.attachButton} disabled={disabled} aria-label="Прикрепить файл" title="Прикрепить файл" onClick={() => input.current?.click()}>
      <Paperclip size={22} aria-hidden="true" />
    </button>
  </>;
}

export function TeamChatVoiceSlot({ disabled, onRecorded, onActiveChange }: Readonly<{ disabled: boolean; onRecorded: (recorded: RecordedVoice) => void; onActiveChange: (active: boolean) => void }>) {
  return <span className={styles.voiceSlot}><VoiceRecorder disabled={disabled} onRecorded={onRecorded} onActiveChange={onActiveChange} /></span>;
}
