"use client";

import type { FormEvent } from "react";

import type { AgentSuggestion } from "@/lib/agent-suggestions-contract";
import { agentSuggestionWords as words } from "@/lib/v3/wording";

import { formatQueueDay } from "../queue/due-bucket";
import { AgentDecision } from "./AgentDecision";

/**
 * Строка предложения агента под «Шаг не задан»: его слова (текст, срок, исполнитель, «почему» мелко), «Принять» и «Не то».
 * «Не то» раскрывает одну необязательную строку причины. Решения принимает родитель (`AgentNextStep`); исполнитель только
 * показывается: у шага дела нет такого поля.
 */
export function AgentSuggestionRow({ suggestion, today, editable, version, busy, asking, reason, onReason, onAsk, onAccept, onDismiss }: Readonly<{
  suggestion: AgentSuggestion;
  today: string;
  editable: boolean;
  version: string | null;
  busy: "accept" | "dismiss" | null;
  asking: boolean;
  reason: string;
  onReason: (value: string) => void;
  onAsk: (value: boolean) => void;
  onAccept: () => void;
  onDismiss: (event: FormEvent) => void;
}>) {
  return (
    <div className="flex flex-col gap-2 border-s-2 border-border ps-3" data-testid="v3-agent-suggestion" aria-label={words.proposalLabel}>
      <p className="t-caption text-fg-2">{suggestion.agentTitle ? `${words.proposalLabel} · ${suggestion.agentTitle}` : words.proposalLabel}</p>
      <p className="min-w-0 break-words t-body-compact text-fg" data-testid="v3-agent-suggestion-text">{suggestion.text}</p>
      <p className="flex flex-wrap items-baseline gap-x-3 t-body-compact text-fg-2">
        {suggestion.dueOn ? <span>{words.due}: <time dateTime={suggestion.dueOn} className="font-mono tabular-nums">{formatQueueDay(suggestion.dueOn, today)}</time></span> : null}
        {suggestion.assigneeName ? <span>{words.assignee}: {suggestion.assigneeName}</span> : null}
      </p>
      <p className="t-caption text-fg-2" data-testid="v3-agent-suggestion-reason">{words.why}: {suggestion.reason}</p>
      {editable ? (
        <AgentDecision busy={busy} canAccept acceptDisabled={version === null} asking={asking} reason={reason}
          onReason={onReason} onAsk={onAsk} onAccept={onAccept} onDismiss={onDismiss} />
      ) : null}
    </div>
  );
}
