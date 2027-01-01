"use server";

/**
 * «Принять» / «Не то» по предложениям агента (документ, сроки, вуз, этап). Тонкая обёртка: сотрудник проверяется здесь
 * (вошёл, не просмотр роли), право на само действие по делу решает база — «Принять» выполняет обычную команду сотрудника.
 * Этап дополнительно сверяется с доской страны дела, как у перетаскивания карточки (база знает только список этапов).
 */
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";

import type { AgentProposalStatus } from "./agent-proposals-contract.ts";
import { isStaffPreview, staffCan } from "./platform-access.ts";
import { AgentProposalError, decideAgentProposal, readAgentCaseProposals } from "./platform-agent-proposals.ts";
import { resolvePlatformActor } from "./platform-auth";
import { parseQueueUuid } from "./platform-student-case-queue-contract.ts";
import { exactActionStringFields } from "./server/action-form-fields";
import { proposalStageOnBoard } from "./v3/agent-proposal-view.ts";
import { agentProposalOutcome } from "./v3/wording";

const CONTROL = /[\u0000-\u001f\u007f]/u;
const DISMISS_REASON_MAX = 300;

export type AgentProposalActionState = Readonly<{
  status: "idle" | AgentProposalStatus;
  /** Прежний id остаётся только при неизвестном исходе: база отдаст прежнюю квитанцию, а не сделает действие дважды. */
  requestId: string;
  message: string | null;
}>;

function outcome(status: AgentProposalStatus, requestId: string | null, kind?: string): AgentProposalActionState {
  const keep = status === "unavailable" && requestId !== null;
  return { status, requestId: keep ? requestId : randomUUID(), message: agentProposalOutcome(status, kind) };
}

const DECISION_FIELDS = ["suggestion_id", "student_case_id", "decision", "dismiss_reason", "request_id"] as const;

export async function decideAgentProposalAction(
  _previous: AgentProposalActionState,
  form: FormData,
): Promise<AgentProposalActionState> {
  let requestId: string | null = null;
  try {
    const fields = exactActionStringFields(form, DECISION_FIELDS);
    requestId = parseQueueUuid(fields?.get("request_id"));
    const suggestionId = parseQueueUuid(fields?.get("suggestion_id"));
    const studentCaseId = parseQueueUuid(fields?.get("student_case_id"));
    const decision = fields?.get("decision");
    const reason = (fields?.get("dismiss_reason") ?? "").replace(/\s+/gu, " ").trim();
    if (!fields || !requestId || !suggestionId || !studentCaseId || (decision !== "accept" && decision !== "dismiss")
      || (decision === "accept" && reason !== "") || [...reason].length > DISMISS_REASON_MAX || CONTROL.test(reason)) {
      return outcome("invalid", requestId);
    }
    const auth = await resolvePlatformActor();
    if (auth.status !== "authenticated") return outcome("forbidden", requestId);
    const actor = auth.actor;
    if (isStaffPreview(actor) || actor.viewOnly) return outcome("preview", requestId);
    if (!staffCan(actor, "admissions.write") && !staffCan(actor, "documents.write")) return outcome("forbidden", requestId);

    // Вид и страна предложения — из базы, а не из формы: от них зависят слова итога и проверка доски.
    const read = await readAgentCaseProposals(actor, studentCaseId);
    if (read.kind !== "ready") return outcome(read.kind === "forbidden" ? "forbidden" : "unavailable", requestId);
    const proposal = read.proposals.find((item) => item.id === suggestionId);
    if (decision === "accept" && proposal?.kind === "stage" && !proposalStageOnBoard(proposal)) return outcome("off_board", requestId);
    // Предложения нет в открытых: ответ на прошлое нажатие мог не дойти. База с тем же id запроса вернёт прежнюю квитанцию,
    // а на чужое решение или замену ответит «уже обработано».

    const status = await decideAgentProposal(actor, { suggestionId, decision, dismissReason: reason || null, requestId });
    for (const path of ["/profile", "/main", "/admissions-pipeline", "/portal", "/portal/documents"]) revalidatePath(path);
    return outcome(status, requestId, proposal?.kind);
  } catch (error) {
    return outcome(error instanceof AgentProposalError ? error.status : "unavailable", requestId);
  }
}
