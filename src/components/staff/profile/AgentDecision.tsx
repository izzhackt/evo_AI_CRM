"use client";

import { useId, type FormEvent } from "react";

import { agentSuggestionWords as words } from "@/lib/v3/wording";

import { QUEUE_CONFIRM, QUEUE_FIELD, QUEUE_SECONDARY } from "../queue/queue-buttons";

/**
 * «Принять» и «Не то» под предложением агента. «Не то» раскрывает одну необязательную строку причины. `canAccept={false}`
 * оставляет только «Не то»: принять уже нечего (дело изменилось или такого этапа нет на доске).
 */
export function AgentDecision({ busy, canAccept, acceptDisabled = false, asking, reason, onReason, onAsk, onAccept, onDismiss }: Readonly<{
  busy: "accept" | "dismiss" | null;
  canAccept: boolean;
  acceptDisabled?: boolean;
  asking: boolean;
  reason: string;
  onReason: (value: string) => void;
  onAsk: (value: boolean) => void;
  onAccept: () => void;
  onDismiss: (event: FormEvent) => void;
}>) {
  const reasonId = useId();
  if (asking) {
    return (
      <form onSubmit={onDismiss} className="flex flex-col gap-2" data-testid="v3-agent-dismiss-form">
        <label htmlFor={reasonId} className="t-label text-fg">{words.dismissReasonLabel}</label>
        <input id={reasonId} value={reason} maxLength={300} onChange={(event) => onReason(event.target.value)} autoComplete="off"
          disabled={busy !== null} className={QUEUE_FIELD} />
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={busy !== null} className={QUEUE_CONFIRM}>{busy === "dismiss" ? words.dismissing : words.dismissSend}</button>
          <button type="button" disabled={busy !== null} onClick={() => { onAsk(false); onReason(""); }} className={QUEUE_SECONDARY}>{words.dismissCancel}</button>
        </div>
      </form>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      {canAccept ? (
        <button type="button" disabled={busy !== null || acceptDisabled} onClick={onAccept} className={QUEUE_CONFIRM}>
          {busy === "accept" ? words.accepting : words.accept}
        </button>
      ) : null}
      <button type="button" disabled={busy !== null} onClick={() => onAsk(true)} className={QUEUE_SECONDARY}>{words.dismiss}</button>
    </div>
  );
}
