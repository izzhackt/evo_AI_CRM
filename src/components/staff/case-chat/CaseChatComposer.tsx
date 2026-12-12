"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import { Icon } from "@/components/icons";
import { QuickReplyMenu } from "@/components/staff/inbox/quick-replies/QuickReplyMenu";
import { useQuickReplies, type QuickRepliesLoader } from "@/components/staff/inbox/quick-replies/useQuickReplies";
import { postCaseChatMessageAction } from "@/lib/platform-case-chat-actions";
import {
  CASE_CHAT_BODY_LIMIT, CASE_CHAT_FAILURE_COPY, CASE_CHAT_INITIAL_ACTION,
  type CaseChatActionState, type CaseChatMessage, type CaseChatPendingAttachment,
} from "@/lib/platform-case-chat-contract";
import { noteStaleDeployment } from "@/lib/stale-deployment";
import { useStaleDeployment } from "@/lib/use-stale-deployment";
import { loadCaseChatQuickRepliesAction } from "@/lib/v3/inbox-quick-replies-actions";

/**
 * Persisted part of the draft: text + pending attachment only. Which message
 * is being quoted is ephemeral, parent-owned state (`replyTo`) — not
 * restored across a reload, only the text and scroll position are (owner
 * plan: "Сохраняются черновик и положение переписки").
 */
type Draft = Readonly<{
  body: string; attachment: CaseChatPendingAttachment | null; requestId: string;
  retryBody?: string; retryQuotedMessageId?: string; retryAttachmentKind?: string; retryAttachmentId?: string;
}>;

export function draftStorageKey(scope: string, caseId: string): string {
  return `evo-case-chat-draft-v1:${scope}:${caseId}`;
}

function readStoredDraft(key: string): Draft | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Draft>;
    if (typeof parsed.body !== "string" || typeof parsed.requestId !== "string") return null;
    return {
      body: parsed.body, requestId: parsed.requestId,
      attachment: parsed.attachment && typeof parsed.attachment === "object"
        && "kind" in parsed.attachment && "id" in parsed.attachment
        ? (parsed.attachment as CaseChatPendingAttachment) : null,
      retryBody: typeof parsed.retryBody === "string" ? parsed.retryBody : undefined,
      retryQuotedMessageId: typeof parsed.retryQuotedMessageId === "string" ? parsed.retryQuotedMessageId : undefined,
      retryAttachmentKind: typeof parsed.retryAttachmentKind === "string" ? parsed.retryAttachmentKind : undefined,
      retryAttachmentId: typeof parsed.retryAttachmentId === "string" ? parsed.retryAttachmentId : undefined,
    };
  } catch { return null; }
}

const subscribeNever = () => () => {};
const clientTrue = () => true;
const serverFalse = () => false;

/**
 * Composer: plain textarea + «Отправить». Frozen-retry semantics copy
 * src/lib/platform-finance-entry-actions.ts + FinanceEntryForms /
 * TeamChatComposer.tsx: on "unavailable" the exact submitted field VALUES
 * (not just the request id) are frozen into retryBody/retryQuotedMessageId/
 * retryAttachmentKind/retryAttachmentId and reused verbatim on the next
 * submit, so a retry can never post a second, slightly-different message —
 * the server's fingerprint-checked receipt table only matches an identical
 * replay. The localStorage read happens in a lazy useState initializer
 * (never in an effect), same split as TeamChatComposer.tsx's own
 * mounted/lazy-init pattern, which also avoids a server/client markup
 * mismatch (localStorage does not exist during SSR).
 */
export function CaseChatComposer(props: Readonly<{
  caseId: string; storageScope: string; pendingAttachment: CaseChatPendingAttachment | null;
  onAttachmentConsumed: () => void;
  replyTo: CaseChatMessage | null; onClearReply: () => void; onSaved: () => void;
  /** Источник списка «/»; страница его не задаёт, подмена нужна тестам. */
  quickRepliesLoader?: QuickRepliesLoader;
}>) {
  const mounted = useSyncExternalStore(subscribeNever, clientTrue, serverFalse);
  // До монтирования — рамка поля без подписи: черновик читается из localStorage только в браузере.
  return mounted
    ? <MountedCaseChatComposer {...props} />
    : <div className="shrink-0 border-t border-border bg-surface px-3 pb-3 pt-2.5" aria-busy="true"><div className="h-[54px] rounded-card border border-border" /></div>;
}

/** Восемь строк поля: дальше оно прокручивается само. */
const COMPOSER_MAX_LINES = 8;

/** Кнопка «×» в строке цитаты и вложения: цель 44 px, подложка при наведении. */
const CHIP_CLOSE = "inline-flex size-11 shrink-0 items-center justify-center rounded-nav text-fg-3 hover:bg-surface-3 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

function MountedCaseChatComposer({
  caseId, storageScope, pendingAttachment, onAttachmentConsumed, replyTo, onClearReply, onSaved,
  quickRepliesLoader = loadCaseChatQuickRepliesAction,
}: Readonly<{
  caseId: string; storageScope: string; pendingAttachment: CaseChatPendingAttachment | null;
  onAttachmentConsumed: () => void;
  replyTo: CaseChatMessage | null; onClearReply: () => void; onSaved: () => void;
  /** Источник списка «/»; страница его не задаёт, подмена нужна тестам. */
  quickRepliesLoader?: QuickRepliesLoader;
}>) {
  const key = draftStorageKey(storageScope, caseId);
  const [initial] = useState<Draft>(() => {
    const stored = readStoredDraft(key);
    if (!stored) return { body: "", attachment: pendingAttachment, requestId: crypto.randomUUID() };
    // A fresh «Обсудить» link-card overrides whatever the stored draft held —
    // silently dropping it looked like the click did nothing.
    return pendingAttachment ? { ...stored, attachment: pendingAttachment } : stored;
  });
  const [draft, setDraft] = useState<Draft>(initial);
  const [storageError, setStorageError] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const consumedAttachment = useRef(false);

  // Notifies the parent that the one-shot ?attach= link-card has been folded
  // into the local draft above — an external-system notification, not local
  // state, so it belongs in an effect (never a raw setDraft call here).
  useEffect(() => {
    if (!pendingAttachment || consumedAttachment.current) return;
    consumedAttachment.current = true;
    try {
      // Persist the link-card before removing its only reloadable URL reference.
      localStorage.setItem(key, JSON.stringify(initial));
      onAttachmentConsumed();
    } catch { /* Keep ?attach until a later draft save or confirmed send succeeds. */ }
  }, [pendingAttachment, onAttachmentConsumed, key, initial]);

  function persist(next: Draft) {
    setDraft(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      if (pendingAttachment) { consumedAttachment.current = true; onAttachmentConsumed(); }
    } catch { setStorageError(true); }
  }

  const [state, setState] = useState<CaseChatActionState>(CASE_CHAT_INITIAL_ACTION);
  const [pending, setPending] = useState(false);
  // Прошлая сборка (A1): отправка не уйдёт до перезагрузки; попытка с тем же
  // request_id уже в localStorage и после неё повторяется без дубля.
  const stale = useStaleDeployment();
  const uncertain = state.status === "unavailable";
  const bodyLength = Array.from(draft.body).length;
  const tooLong = bodyLength > CASE_CHAT_BODY_LIMIT;
  const canSend = !pending && !stale && (draft.body.trim().length > 0 || draft.attachment !== null) && !tooLong;

  // «/» открывает быстрые ответы из «Базы знаний» (решение владельца 11.12.2026); текст только вставляется в поле.
  const quick = useQuickReplies({
    value: draft.body, onChange: (body) => persist({ ...draft, body }), textareaRef: textarea,
    disabled: pending || uncertain, loader: quickRepliesLoader, quiet: true,
  });

  // Поле растёт с текстом до восьми строк.
  useLayoutEffect(() => {
    const field = textarea.current;
    if (!field) return;
    const style = getComputedStyle(field);
    const line = parseFloat(style.lineHeight) || 24;
    const chrome = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    field.style.height = "auto";
    const next = Math.min(field.scrollHeight, line * COMPOSER_MAX_LINES + chrome);
    field.style.height = `${next}px`;
    field.style.overflowY = field.scrollHeight > next ? "auto" : "hidden";
  }, [draft.body]);

  async function submit(form: FormData) {
    setPending(true);
    const attempted: Draft = {
      ...draft,
      retryBody: draft.body, retryQuotedMessageId: replyTo?.id ?? "",
      retryAttachmentKind: draft.attachment?.kind ?? "", retryAttachmentId: draft.attachment?.id ?? "",
    };
    persist(attempted);
    try {
      const result = await postCaseChatMessageAction(CASE_CHAT_INITIAL_ACTION, form);
      if (result.status === "saved") {
        const empty: Draft = { body: "", attachment: null, requestId: crypto.randomUUID() };
        persist(empty);
        try { localStorage.removeItem(key); } catch { setStorageError(true); }
        onAttachmentConsumed();
        onClearReply();
        onSaved();
        textarea.current?.focus();
      } else if (result.status !== "unavailable") {
        persist({ ...draft, requestId: crypto.randomUUID(), retryBody: undefined, retryQuotedMessageId: undefined, retryAttachmentKind: undefined, retryAttachmentId: undefined });
      }
      setState(result);
    } catch (cause) {
      noteStaleDeployment(cause);
      setState({ status: "unavailable", requestId: draft.requestId });
    } finally {
      setPending(false);
    }
  }

  return (
    <form action={submit} className="relative shrink-0 border-t border-border bg-surface px-3 pb-3 pt-2.5" aria-label="Новое сообщение">
      <input type="hidden" name="case_id" value={caseId} />
      <input type="hidden" name="request_id" value={draft.requestId} />
      <input type="hidden" name="body" value={draft.retryBody ?? draft.body} />
      <input type="hidden" name="quoted_message_id" value={draft.retryQuotedMessageId ?? replyTo?.id ?? ""} />
      <input type="hidden" name="attachment_kind" value={draft.retryAttachmentKind ?? draft.attachment?.kind ?? ""} />
      <input type="hidden" name="attachment_id" value={draft.retryAttachmentId ?? draft.attachment?.id ?? ""} />

      {replyTo ? (
        <div className="mb-2 flex min-h-11 items-center justify-between gap-2 rounded-ctl border border-border bg-bg ps-3">
          <p className="min-w-0 truncate t-body-compact text-fg-2">{replyTo.authorName}: {replyTo.body}</p>
          <button type="button" className={CHIP_CLOSE} aria-label="Убрать цитату" onClick={onClearReply}>
            <Icon name="x" size={16} className="shrink-0" />
          </button>
        </div>
      ) : null}
      {draft.attachment ? (
        <div className="mb-2 flex min-h-11 items-center justify-between gap-2 rounded-ctl border border-border bg-bg ps-3">
          <span className="min-w-0 truncate t-body-compact text-fg-2">{draft.attachment.kind === "document" ? "Прикреплён документ дела" : "Прикреплена задача дела"}</span>
          <button type="button" className={CHIP_CLOSE} aria-label="Убрать вложение" onClick={() => persist({ ...draft, attachment: null })}>
            <Icon name="x" size={16} className="shrink-0" />
          </button>
        </div>
      ) : null}

      {quick.open ? <QuickReplyMenu listId={quick.listId} items={quick.items} activeIndex={quick.activeIndex} message={quick.message} onPick={quick.pick} onHover={quick.hover} /> : null}
      {/* Одна рамка, как у чата WhatsApp: поле растёт, справа круглая «Отправить» —
          красная, только когда есть что отправить. Фокус рисует рамка, а не поле внутри неё. */}
      <div className="flex items-end gap-1 rounded-card border border-border bg-surface p-1 focus-within:border-control-edge has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-focus-ring">
        <label className="sr-only" htmlFor={`${key}-body`}>Сообщение в переписке</label>
        <textarea
          id={`${key}-body`} ref={textarea} value={draft.body} rows={1} maxLength={CASE_CHAT_BODY_LIMIT + 200}
          readOnly={pending || uncertain}
          placeholder="Сообщение…" aria-invalid={tooLong || undefined} data-composer-input=""
          className="min-h-11 min-w-0 flex-1 resize-none bg-transparent px-2 py-2.5 t-body text-fg outline-none placeholder:text-fg-3"
          {...quick.fieldProps}
          onChange={(event) => { persist({ ...draft, body: event.target.value }); quick.syncCaret(event.target.selectionStart); }}
          onSelect={(event) => quick.syncCaret(event.currentTarget.selectionStart)}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={() => { composing.current = false; }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || composing.current || event.keyCode === 229) return;
            if (quick.onKeyDown(event)) { event.preventDefault(); return; }
            // Клавиши те же, что у чата WhatsApp (решение владельца 24.10.2026): Enter или Ctrl/⌘+Enter
            // отправляют, Shift+Enter — новая строка; на сенсорном экране Enter — новая строка.
            if (event.key !== "Enter" || event.shiftKey || event.altKey) return;
            const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
            if (coarse && !event.ctrlKey && !event.metaKey) return;
            event.preventDefault();
            if (canSend && !uncertain) event.currentTarget.form?.requestSubmit();
          }}
        />
        {uncertain ? (
          <button type="submit" disabled={!canSend} className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-ctl bg-accent px-4 t-label text-on-accent hover:bg-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-fg-3">
            Повторить
          </button>
        ) : (
          <button type="submit" disabled={!canSend} aria-label={pending ? "Отправляем…" : "Отправить"}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent hover:bg-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-fg-3">
            <Icon name={pending ? "clock" : "send"} size={20} className="shrink-0" />
          </button>
        )}
      </div>
      {tooLong ? <p role="alert" className="mt-1 t-body-compact text-danger">Сократите сообщение до {CASE_CHAT_BODY_LIMIT} символов.</p> : null}
      {state.status !== "idle" && state.status !== "saved" ? <p role="alert" className="mt-1 t-body-compact text-danger">{CASE_CHAT_FAILURE_COPY[state.status]}</p> : null}
      {storageError ? <p className="mt-1 t-body-compact text-fg-3">Браузер не сохраняет черновик в этой вкладке.</p> : null}
    </form>
  );
}
