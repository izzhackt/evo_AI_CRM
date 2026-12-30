"use client";

import { useRef, useState, type FormEvent } from "react";

import { decideAgentProposalAction } from "@/lib/platform-agent-proposals-actions";
import type { AgentProposalView } from "@/lib/v3/agent-proposal-view";
import { agentProposalOutcome } from "@/lib/v3/wording";

import { formatQueueDay } from "../queue/due-bucket";
import { AgentDecision } from "./AgentDecision";

/**
 * Одно предложение агента: что изменить, почему и решение. «Принять» выполняет обычное действие сотрудника в базе с его
 * правами; итог отдаётся панели (предложение уходит из списка). Неизвестный исход повторяется тем же id.
 */
export function AgentProposalRow({ proposal, studentCaseId, today, editable, onDecided }: Readonly<{
  proposal: AgentProposalView;
  studentCaseId: string;
  today: string;
  editable: boolean;
  onDecided: (id: string, message: string) => void;
}>) {
  const [busy, setBusy] = useState<"accept" | "dismiss" | null>(null);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef<string | null>(null);
  const lock = useRef(false);

  async function decide(decision: "accept" | "dismiss", event?: FormEvent) {
    event?.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setBusy(decision);
    setError(null);
    const id = requestId.current ?? crypto.randomUUID();
    requestId.current = id;
    try {
      const form = new FormData();
      form.set("suggestion_id", proposal.id);
      form.set("student_case_id", studentCaseId);
      form.set("decision", decision);
      form.set("dismiss_reason", decision === "dismiss" ? reason : "");
      form.set("request_id", id);
      const state = await decideAgentProposalAction({ status: "idle", requestId: id, message: null }, form);
      if (state.status === "accepted" || state.status === "dismissed") return onDecided(proposal.id, state.message ?? "");
      requestId.current = state.status === "unavailable" ? id : null;
      setError(state.message);
    } catch {
      setError(agentProposalOutcome("unavailable"));
    } finally {
      lock.current = false;
      setBusy(null);
    }
  }

  return (
    <li className="flex flex-col gap-2 border-t border-border pt-3 first:border-t-0 first:pt-0" data-testid="v3-agent-proposal">
      <p className="min-w-0 break-words t-body-compact font-semibold text-fg">
        {proposal.title}
        {proposal.dueOn ? <> <time dateTime={proposal.dueOn} className="tabular-nums">{formatQueueDay(proposal.dueOn, today)}</time></> : null}
      </p>
      {proposal.note ? <p className="min-w-0 break-words t-body-compact text-fg-2">{proposal.note}</p> : null}
      <p className="min-w-0 break-words t-caption text-fg-2">{proposal.agentTitle ? `${proposal.agentTitle}: ` : ""}{proposal.reason}</p>
      {proposal.blocked ? <p className="t-body-compact text-fg-2" data-testid="v3-agent-proposal-blocked">{proposal.blocked}</p> : null}
      {editable ? (
        <AgentDecision busy={busy} canAccept={proposal.blocked === null} asking={asking} reason={reason}
          onReason={setReason} onAsk={setAsking} onAccept={() => void decide("accept")} onDismiss={(event) => void decide("dismiss", event)} />
      ) : null}
      {error ? <p role="alert" className="t-body-compact text-danger">{error}</p> : null}
    </li>
  );
}
