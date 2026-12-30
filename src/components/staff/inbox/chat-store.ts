"use client";

import { useSyncExternalStore } from "react";

import type { ChatAttachment, LocalChatSend } from "@/lib/v3/whatsapp-chat";

/**
 * Черновик и очередь отправки одного чата в этом браузере (решение владельца
 * 06.10.2026). Хранится в localStorage по ключу «организация · сотрудник ·
 * чат»: перезагрузка не теряет ни текст, ни сообщение, ушедшее на сервер без
 * ответа, — его повтор тем же requestId безопасен (сервер воспроизводит
 * записанный ответ и не отправляет второй раз).
 *
 * Внешнее хранилище, а не состояние React: на сервере и при гидратации оно
 * пустое (`getServerSnapshot`), в браузере — прочитанное, без расхождения
 * разметки и без записи состояния в эффекте.
 */
export type ChatStoreState = Readonly<{
  draft: string;
  /** Приложенные файлы из «/», ещё не отправленные. */
  attachments?: readonly ChatAttachment[];
  local: readonly LocalChatSend[];
  /** requestId последних отправок, бывших файлом: пузырь с сервера этого не говорит. */
  files?: readonly string[];
  /** Идут на сервер прямо сейчас (не сохраняется). */
  inFlight: readonly string[];
  storageError: boolean;
}>;

const EMPTY: ChatStoreState = Object.freeze({ draft: "", local: Object.freeze([]), inFlight: Object.freeze([]), storageError: false });
const cache = new Map<string, ChatStoreState>();
const listeners = new Map<string, Set<() => void>>();

const STATES = new Set(["sending", "queued", "stuck", "lost", "sent", "unknown", "rejected", "refused"]);

function parseAttachment(value: unknown): ChatAttachment | null {
  if (typeof value !== "object" || value === null) return null;
  const { nodeId, title, pack } = value as Record<string, unknown>;
  return typeof nodeId === "string" && typeof title === "string"
    ? Object.freeze({ nodeId, title, ...(typeof pack === "string" ? { pack } : {}) }) : null;
}

/** Сколько отправок помнит чат: пакет — это текст и до 20 файлов. */
const LOCAL_LIMIT = 60;

function parseLocal(value: unknown): LocalChatSend | null {
  if (typeof value !== "object" || value === null) return null;
  const item = value as Record<string, unknown>;
  if (
    typeof item.requestId !== "string" || typeof item.text !== "string" || typeof item.sourceMessageId !== "string"
    || typeof item.createdAt !== "string" || typeof item.state !== "string" || !STATES.has(item.state)
  ) return null;
  // Прерванная перезагрузкой отправка ждёт повтора тем же запросом.
  return Object.freeze({
    requestId: item.requestId,
    text: item.text,
    sourceMessageId: item.sourceMessageId,
    createdAt: item.createdAt,
    state: item.state as LocalChatSend["state"],
    messageId: typeof item.messageId === "string" ? item.messageId : null,
    attemptId: typeof item.attemptId === "string" ? item.attemptId : null,
    refusal: typeof item.refusal === "string" ? item.refusal as LocalChatSend["refusal"] : null,
    queuedAnswers: typeof item.queuedAnswers === "number" && Number.isSafeInteger(item.queuedAnswers) && item.queuedAnswers >= 0
      ? item.queuedAnswers : 0,
    file: parseAttachment(item.file),
    after: typeof item.after === "string" ? item.after : null,
    dispatched: item.dispatched === true,
    resent: item.resent === true,
  });
}

function load(key: string): ChatStoreState {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as { draft?: unknown; file?: unknown; attachments?: unknown; local?: unknown; files?: unknown };
    const local = Array.isArray(parsed.local)
      ? parsed.local.map(parseLocal).filter((item): item is LocalChatSend => item !== null).slice(-LOCAL_LIMIT)
      : [];
    // Черновик прежнего вида хранил один файл в `file`.
    const attachments = (Array.isArray(parsed.attachments) ? parsed.attachments : [parsed.file])
      .flatMap((value) => parseAttachment(value) ?? []);
    return Object.freeze({
      draft: typeof parsed.draft === "string" ? parsed.draft : "",
      attachments: Object.freeze(attachments),
      local: Object.freeze(local),
      files: Array.isArray(parsed.files) ? parsed.files.filter((id): id is string => typeof id === "string").slice(-LOCAL_LIMIT) : [],
      inFlight: Object.freeze([]),
      storageError: false,
    });
  } catch {
    return Object.freeze({ ...EMPTY, storageError: true });
  }
}

export function readChatStore(key: string): ChatStoreState {
  let state = cache.get(key);
  if (!state) {
    state = load(key);
    cache.set(key, state);
  }
  return state;
}

export function writeChatStore(key: string, update: (previous: ChatStoreState) => ChatStoreState): void {
  const previous = readChatStore(key);
  let next = update(previous);
  if (next === previous) return;
  try {
    if (next.draft === "" && !next.attachments?.length && next.local.length === 0 && !next.files?.length) window.localStorage.removeItem(key);
    else {
      const files = next.files?.length ? next.files : undefined;
      const attachments = next.attachments?.length ? next.attachments : undefined;
      window.localStorage.setItem(key, JSON.stringify({ draft: next.draft, attachments, local: next.local, files }));
    }
    if (next.storageError) next = Object.freeze({ ...next, storageError: false });
  } catch {
    next = Object.freeze({ ...next, storageError: true });
  }
  cache.set(key, next);
  for (const listener of listeners.get(key) ?? []) listener();
}

function subscribe(key: string, listener: () => void): () => void {
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(listener);
  return () => { set.delete(listener); };
}

export function useChatStore(key: string): ChatStoreState {
  return useSyncExternalStore(
    (listener) => subscribe(key, listener),
    () => readChatStore(key),
    () => EMPTY,
  );
}

export function chatStoreKey(scope: string, conversationId: string): string {
  return `evo-whatsapp-chat-v1:${scope}:${conversationId}`;
}

/**
 * Вставка в поле ответа без отправки — шов для будущего окна ИИ (план ИИ-агента
 * §12.1, «Вставить в ответ»): текст добавляется к написанному, ничего не
 * стирается и не отправляется.
 */
export function appendChatDraft(key: string, text: string): void {
  writeChatStore(key, (previous) => ({
    ...previous,
    draft: previous.draft.trim() === "" ? text : `${previous.draft.trimEnd()}\n${text}`,
  }));
}
