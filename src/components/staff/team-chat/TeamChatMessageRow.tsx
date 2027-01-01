"use client";

import { useActionState, useLayoutEffect, useRef, useState } from "react";
import { teamChatCommandAction } from "@/lib/platform-team-chat-actions";
import { PLATFORM_ORGANIZATION_TIMEZONE } from "@/lib/platform-organization-time";
import { TEAM_CHAT_INITIAL_ACTION, type TeamChatActionState, type TeamChatFailure, type TeamChatMessage, type TeamChatParticipant } from "@/lib/platform-team-chat";
import { TEAM_CHAT_COMMAND_FAILURE_COPY } from "@/lib/team-chat-command-feedback";
import type { TeamChatQuote } from "@/lib/platform-team-chat-timeline";
import { plainTextLinks } from "@/lib/plain-text-links";
import { noteStaleDeployment } from "@/lib/stale-deployment";
import { Icon } from "@/components/icons";
import { shortPersonName } from "@/components/staff/queue/person-name";
import { chatTime } from "@/lib/v3/whatsapp-chat";
import { QUEUE_CONFIRM } from "@/components/staff/queue/queue-buttons";
import { TeamChatAttachments } from "./TeamChatAttachments";
import styles from "./team-chat.module.css";

export type TeamChatDeletionAttempt = { message: TeamChatMessage; requestId: string; isOwn: boolean };

export function TeamChatMessageRow({ message, quote, ownMembershipId, canModerate, participants, onReply, onEdit, onDelete, onQuote, highlighted = false, continuation = false }: {
  message: TeamChatMessage; quote: TeamChatQuote | null; ownMembershipId: string; canModerate: boolean;
  participants: readonly TeamChatParticipant[]; onReply: (message: TeamChatMessage) => void;
  onEdit: (message: TeamChatMessage) => void; onDelete: (message: TeamChatMessage) => void; onQuote: (id: string) => void; highlighted?: boolean; continuation?: boolean;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const [linkState, setLinkState] = useState<"idle" | "copied" | "failed">("idle");
  const isOwn = message.authorMembershipId === ownMembershipId;
  // Что отмечается увиденным: чужое и не удалённое — на тексте, а у голосового и файла без текста на вложениях.
  const seenId = message.deletedAt || isOwn ? undefined : message.id.toLowerCase();
  // replyCount counts legacy root children, not incoming direct quotes to a reply.
  const compactDeleted = Boolean(message.deletedAt) && message.parentMessageId === null
    && message.replyCount === 0 && quote === null;
  const mentionedNames = message.mentionedMembershipIds.map((id) => participants.find((person) => person.membershipId === id)?.displayName ?? "Участник");
  function closeMenu() { if (menu.current) menu.current.open = false; }
  // «Копировать ссылку» копирует адрес сообщения; если браузер не даёт доступ к буферу — честно говорит об этом,
  // а не уводит страницу на тот же адрес без копии.
  async function copyLink() {
    const path = `/team-chat?channel=${message.channelKey}&message=${message.id}`;
    let next: "copied" | "failed" = "copied";
    try { await navigator.clipboard.writeText(`${window.location.origin}${path}`); } catch { next = "failed"; }
    setLinkState(next);
    setTimeout(() => setLinkState("idle"), 2000);
  }
  // Время (и «изменено») — в конце текста; у сообщения только с файлами — своей строкой под ними.
  const meta = <span className={`t-meta ${styles.inlineMeta}`}>
    {message.editedAt && !message.deletedAt ? <span className={styles.muted}>изменено</span> : null}
    <time className="tabular-nums" dateTime={message.createdAt} title={new Date(message.createdAt).toLocaleString("ru-RU", { dateStyle: "long", timeStyle: "short", timeZone: PLATFORM_ORGANIZATION_TIMEZONE })}>{chatTime(message.createdAt)}</time>
  </span>;
  return <article id={`team-message-channel-${message.id}`} data-chat-row={message.id} tabIndex={-1}
    className={`${styles.message} ${isOwn ? styles.ownMessage : ""} ${highlighted ? styles.highlighted : ""} ${continuation ? styles.continuation : ""} ${compactDeleted ? styles.compactDeleted : ""}`}>
    <div className={styles.messageContent}>
      {/* Автор — коротким именем над первым сообщением ряда; полное имя — в подсказке и для читалки. Своё сообщение без автора. */}
      {continuation || isOwn ? <span className={styles.srOnly}>{message.authorName}</span>
        : <div className={`t-meta ${styles.messageHeader}`}><strong title={message.authorName}>{shortPersonName(message.authorName)}</strong></div>}
      <div className={styles.bubble}>
        {quote ? <button id={`team-quote-${message.id}`} type="button" className={styles.quote} onClick={() => onQuote(quote.id)} aria-label={`Перейти к сообщению ${quote.authorName}`}>
          <strong>{quote.authorName}</strong><span>{quote.deletedAt ? "Сообщение удалено" : quote.bodyPreview}</span>
        </button> : null}
        {message.deletedAt || message.body ? <p className={`t-body-compact ${message.deletedAt ? styles.muted : styles.body}`} data-chat-body={seenId}>
          {message.deletedAt ? "Сообщение удалено" : plainTextLinks(message.body).map((part, index) => part.href ? <a key={index} href={part.href} target="_blank" rel="noopener noreferrer" className="text-accent-text underline underline-offset-2">{part.text}</a> : part.text)}
          {meta}
        </p> : null}
        {!message.deletedAt && message.attachments?.length ? <TeamChatAttachments attachments={message.attachments} seenId={message.body ? undefined : seenId} /> : null}
        {!message.deletedAt && !message.body ? <p className="t-body-compact">{meta}</p> : null}
        {!message.deletedAt && mentionedNames.length ? <p className={styles.mentionNames}>@{mentionedNames.join(", @")}</p> : null}
        <div className={styles.messageFooter}>
          <button type="button" className={styles.textButton} aria-label="Ответить" title="Ответить" onClick={() => onReply(message)}><Icon name="message-circle" size={18} /></button>
          <details ref={menu} className={styles.messageMenu}>
            <summary aria-label="Действия с сообщением"><Icon name="more-horizontal" size={20} /></summary>
            <div className={styles.menuItems}>
              {!message.deletedAt && isOwn ? <button type="button" className={styles.textButton} onClick={() => { onEdit(message); closeMenu(); }}>Изменить</button> : null}
              {!message.deletedAt && (isOwn || canModerate) ? <button type="button" className={styles.textButton} onClick={() => { onDelete(message); closeMenu(); }}>{isOwn ? "Удалить" : "Модерация"}</button> : null}
              <button type="button" className={styles.textButton} onClick={() => { void copyLink(); }}>{linkState === "copied" ? "Ссылка скопирована" : linkState === "failed" ? "Не удалось скопировать" : "Копировать ссылку"}</button>
            </div>
          </details>
        </div>
      </div>
    </div>
  </article>;
}

/** Kept above the feed so context/search navigation cannot discard an unknown request. */
export function TeamChatDeleteConfirmation({ attempt, visible, onCancel, onSaved, onFailure }: {
  attempt: TeamChatDeletionAttempt; visible: boolean; onCancel: (uncertain: boolean) => void;
  onSaved: () => void; onFailure: (failure: TeamChatFailure) => void;
}) {
  const { message, requestId, isOwn } = attempt;
  const [reason, setReason] = useState("");
  const mounted = useRef(true);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [state, action, pending] = useActionState(async (): Promise<TeamChatActionState> => {
    if (!mounted.current) return { status: "unavailable", requestId, messageId: null };
    const form = new FormData();
    form.set("channel", message.channelKey); form.set("request_id", requestId);
    form.set("input", JSON.stringify({ operation: isOwn ? "delete" : "moderate", messageId: message.id,
      expectedVersion: message.version, ...(!isOwn ? { reason } : {}) }));
    let result: TeamChatActionState;
    try { result = await teamChatCommandAction(TEAM_CHAT_INITIAL_ACTION, form); }
    catch (cause) { noteStaleDeployment(cause); result = { status: "unavailable", requestId, messageId: null }; }
    if (!mounted.current) return result;
    if (result.status === "saved") onSaved();
    else if (result.status === "forbidden") onFailure("forbidden");
    return result;
  }, TEAM_CHAT_INITIAL_ACTION);
  if (!visible) return null;
  const cancel = () => { if (!pending) onCancel(state.status === "unavailable"); };
  return <form action={action} className={styles.confirmation} data-chat-overlay="true" aria-label={isOwn ? "Подтвердить удаление" : "Модерация сообщения"}
    onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); cancel(); } }}>
    <p>{isOwn ? "Удалить текст сообщения? Ответы останутся." : "Удалить сообщение как администратор? Причина останется в журнале."}</p>
    <p className={styles.draftPreview}>{message.body}</p>
    {!isOwn ? <label className={styles.label}>Причина модерации<input autoFocus value={reason} minLength={3} maxLength={500} required
      readOnly={pending || state.status === "unavailable"} onChange={(event) => setReason(event.target.value)} /></label> : null}
    <div className={styles.messageActions}>
      <button type="submit" autoFocus={isOwn} className={QUEUE_CONFIRM} disabled={pending}>{pending ? "Удаляем…" : state.status === "unavailable" ? "Повторить тот же запрос" : "Подтвердить удаление"}</button>
      <button type="button" className={styles.secondary} disabled={pending} onClick={cancel}>Отмена</button>
    </div>
    {state.status !== "saved" && state.status !== "idle" ? <p role="alert" className={styles.error}>{TEAM_CHAT_COMMAND_FAILURE_COPY[isOwn ? "delete" : "moderate"][state.status]}</p> : null}
  </form>;
}
