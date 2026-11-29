"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRightIcon, CheckIcon } from "lucide-react";

import { StatusChip } from "@/components/staff/blocks/StatusChip";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { ActionMessage } from "@/components/staff/ai-agents/Notices";
import { useAgentsAction } from "@/components/staff/ai-agents/useAgentsAction";
import { useDirtyGuard } from "@/components/staff/ai-agents/useDirtyGuard";
import { personInitials } from "@/components/staff/queue/person-name";
import { AI_AGENT_DRAFT_CHANNEL_LABELS, AI_AGENT_LIMITS, type AiAgentDraftRow } from "@/lib/ai-agents/contract";
import { decideAiAgentDraftAction } from "@/lib/platform-ai-agents-actions";
import { draftStatusWords, draftTargetHref, formatDateTimeRu, relativeTimeRu } from "@/lib/v3/ai-agents-view";
import { WAZZUP_READ_ONLY_LINE, isReceiveOnlyDraft } from "@/lib/v3/wazzup-words";

import { NextChatDraftActions } from "./NextChatDraftActions";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Черновик ответа клиенту прямо в ответе агента (холст «Чат C v2», 28.11.2026): кому · канал · когда, что написал клиент (если
 * сообщение есть в данных), «Черновик» и решение. Действия и слова — те же, что у карточки «На одобрение» (`DraftCard`):
 * `decideAiAgentDraftAction` с правкой текста, «Отправлено» и причины словами, WhatsApp только на чтение, «действует до»,
 * пока срок близок. Решать может только держатель `ai.agent.manage` вне просмотра роли — остальные видят состояние словом.
 * Результат («Отправлено», «Отклонён») — «живая» строка (`role="status"`), и фокус не пропадает вместе с кнопками: кто решал
 * с клавиатуры, оказывается на ней (при отказе — снова на «Одобрить и отправить»), а не на <body>; следующий черновик сам
 * фокус не получает — случайное второе «Enter» не отправило бы его без чтения.
 */
export function NextChatDraft({ draft, canDecide, now }: Readonly<{ draft: AiAgentDraftRow; canDecide: boolean; now: string }>) {
  const original = draft.editedText ?? draft.text;
  const [text, setText] = useState(original);
  const [editing, setEditing] = useState(false);
  const { state, pending, submit } = useAgentsAction(decideAiAgentDraftAction);
  const card = useRef<HTMLLIElement>(null);
  const result = useRef<HTMLParagraphElement>(null);
  const regain = useRef(false);
  const wasPending = useRef(false);
  const outcome = state.draftStatus && state.draftStatus !== "pending" ? state.draftStatus : null;
  const open = draft.status === "pending" && outcome === null;
  const edited = text.trim() !== draft.text.trim();
  useDirtyGuard(open && canDecide && edited);
  const failure = state.failureCode ?? (draft.status === "pending" ? draft.failureCode : null);
  const receiveOnly = open && isReceiveOnlyDraft(draft.channel, failure);
  const words = outcome ? draftStatusWords({ status: outcome, failureCode: state.failureCode ?? null, sentByAgent: false }) : draftStatusWords(draft);
  const sent = (outcome ?? draft.status) === "sent";
  const who = draft.targetLabel?.trim() || "Клиент";
  const href = draftTargetHref(draft);
  const soon = open && Date.parse(draft.expiresAt) - Date.parse(now) < DAY_MS;
  const max = draft.channel === "whatsapp" ? AI_AGENT_LIMITS.whatsappTextMaxChars : AI_AGENT_LIMITS.portalTextMaxChars;

  // Решение принято (или отказано): кнопки, на которых стоял фокус, заперты или исчезли — возвращаем его в карточку.
  useEffect(() => {
    const settled = wasPending.current && !pending;
    wasPending.current = pending;
    if (!settled || !regain.current) return;
    regain.current = false;
    const target = result.current ?? card.current?.querySelector<HTMLElement>('[data-testid="v3-aia-approve"]');
    target?.focus({ preventScroll: true });
  }, [pending]);

  function decide(decision: "approve" | "discard") {
    regain.current = Boolean(card.current?.contains(document.activeElement));
    setEditing(false);
    submit({ draft_id: draft.id, decision, edited_text: decision === "approve" && edited ? text : "" });
  }

  return (
    <li ref={card} className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-3.5 md:grid md:grid-cols-[2rem_minmax(0,1fr)] md:gap-x-3 md:pe-[1.125rem] md:pb-4" data-testid="v3-aia-draft" data-status={outcome ?? draft.status}>
      <div className="grid grid-cols-[2.25rem_minmax(0,1fr)] items-center gap-x-3 md:contents">
        <span aria-hidden="true" className="flex size-9 items-center justify-center rounded-full bg-bg t-caption text-fg md:size-8">{personInitials(who) || "?"}</span>
        <p className="min-w-0 t-body-compact text-fg-3 md:hidden">
          <span className="block truncate t-item text-fg">{who}</span>
          {AI_AGENT_DRAFT_CHANNEL_LABELS[draft.channel]} · {relativeTimeRu(draft.createdAt, now)}
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <div className={cn("flex flex-col gap-0.5 md:pt-1.5", draft.sourceMessage ? null : "max-md:hidden")}>
          <p className="t-body-compact text-fg-3 max-md:hidden">
            <span className="t-item text-fg">{who}</span> · {AI_AGENT_DRAFT_CHANNEL_LABELS[draft.channel]} · {relativeTimeRu(draft.createdAt, now)}
          </p>
          {draft.sourceMessage ? <p className="whitespace-pre-wrap break-words t-body-compact text-fg-2">«{draft.sourceMessage.text}»</p> : null}
        </div>
        <div className="rounded-xl bg-bg px-3.5 pb-3 pt-[11px]">
          {editing ? (
            <>
              <label htmlFor={`aia-chat-draft-${draft.id}`} className="mb-1 block t-caption text-fg-3">Черновик</label>
              <Textarea
                id={`aia-chat-draft-${draft.id}`} value={text} maxLength={max} rows={4} disabled={pending} autoFocus
                onChange={(event) => setText(event.target.value)}
                className="min-h-28 border-control-edge t-body hover:bg-surface"
                data-testid="v3-aia-draft-text"
              />
            </>
          ) : (
            <>
              <p className="t-caption text-fg-3">Черновик</p>
              <p className="whitespace-pre-wrap break-words t-body text-fg">{text}</p>
            </>
          )}
        </div>
        {draft.reason && open ? <p className="t-meta text-fg-3">Почему так: {draft.reason}</p> : null}
        {receiveOnly ? <p className="t-body-compact text-fg-2" data-testid="v3-aia-draft-readonly">{WAZZUP_READ_ONLY_LINE}</p> : null}
        {soon ? <p className="t-meta text-warn">Действует до {formatDateTimeRu(draft.expiresAt, now)}</p> : null}
        {open && canDecide ? (
          <NextChatDraftActions
            who={who} text={text} pending={pending} editing={editing} receiveOnly={receiveOnly}
            onApprove={() => decide("approve")} onDiscard={() => decide("discard")}
            onEdit={() => { if (editing) setText(original); setEditing(!editing); }}
          />
        ) : sent ? (
          <p ref={result} tabIndex={-1} role="status" className="flex min-h-6 items-center gap-1.5 t-item text-ok" data-testid="v3-aia-draft-sent">
            <CheckIcon aria-hidden="true" className="size-4" strokeWidth={2.25} />
            Отправлено{draft.sentByAgent && !outcome ? <span className="t-meta text-fg-3">· агент сам (Авто)</span> : null}
          </p>
        ) : (
          <p ref={result} tabIndex={-1} role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="v3-aia-draft-state">
            <StatusChip label={words.label} tone={words.tone} />
            {words.note && !receiveOnly ? <span className="t-body-compact text-fg-2">{words.note}</span> : null}
          </p>
        )}
        {failure === "whatsapp_unavailable" && draft.channel === "whatsapp" && open ? (
          <p className="t-body-compact text-fg-2">Подключите WhatsApp в <Link href="/settings" className="underline underline-offset-4">Настройки → Интеграции</Link> — затем одобрите черновик ещё раз.</p>
        ) : null}
        {state.status === "failed" || state.draftStatus === "pending" ? <ActionMessage state={state} testId="v3-aia-draft-result" /> : null}
        {sent && href ? (
          <Link href={href} className="-my-2 inline-flex min-h-11 w-fit items-center gap-1 t-label text-fg underline-offset-4 hover:underline focus-visible:underline" data-testid="v3-aia-draft-open">
            {draft.channel === "whatsapp" ? "Открыть чат" : "Открыть переписку"}<span className="sr-only">: {who}</span><ArrowRightIcon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
          </Link>
        ) : null}
      </div>
    </li>
  );
}
