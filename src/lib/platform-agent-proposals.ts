/**
 * Чтение и решение по предложениям агента (дело целиком: документы, сроки, вуз, этап). Только RPC сотрудника
 * (`authenticated`): права проверяет база — «Принять» выполняет обычную команду сотрудника с его правами.
 */
import type { ActivePlatformActor } from "./platform-auth";
import {
  agentProposalStatusFromRpcError,
  parseAgentCaseProposals,
  parseAgentProposalDecided,
  type AgentProposal,
  type AgentProposalDecision,
  type AgentProposalStatus,
} from "./agent-proposals-contract.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

type RpcClient = Readonly<{
  schema(name: "platform"): { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }> };
}>;

async function defaultClient(): Promise<RpcClient> {
  if (typeof window !== "undefined") throw new Error("Agent proposals are server-only.");
  const { createSupabaseServerClient } = await import("./supabase/server");
  return (await createSupabaseServerClient()) as unknown as RpcClient;
}

export type AgentProposalsRead =
  | Readonly<{ kind: "ready"; proposals: readonly AgentProposal[] }>
  | Readonly<{ kind: "forbidden" }>
  | Readonly<{ kind: "unavailable" }>;

/** Предложения по делу, ждущие решения — `agent_case_proposals_v1`. Сбой — «не прочитано», а не «предложений нет». */
export async function readAgentCaseProposals(
  actor: Pick<ActivePlatformActor, "organizationId">,
  studentCaseId: string,
  client?: RpcClient,
): Promise<AgentProposalsRead> {
  if (!UUID.test(studentCaseId) || !UUID.test(actor.organizationId)) return { kind: "unavailable" };
  try {
    const response = await (client ?? await defaultClient()).schema("platform").rpc("agent_case_proposals_v1", {
      p_organization_id: actor.organizationId,
      p_student_case_id: studentCaseId,
    });
    const error = response.error as { code?: unknown } | null;
    if (error?.code === "42501") return { kind: "forbidden" };
    if (error) return { kind: "unavailable" };
    const proposals = parseAgentCaseProposals(response.data);
    return proposals === null ? { kind: "unavailable" } : { kind: "ready", proposals };
  } catch {
    return { kind: "unavailable" };
  }
}

export class AgentProposalError extends Error {
  readonly status: Exclude<AgentProposalStatus, "accepted" | "dismissed" | "preview" | "off_board">;

  constructor(status: Exclude<AgentProposalStatus, "accepted" | "dismissed" | "preview" | "off_board">) {
    super("Agent proposal decision failed.");
    this.name = "AgentProposalError";
    this.status = status;
  }
}

export type DecideAgentProposalCommand = Readonly<{
  suggestionId: string;
  decision: AgentProposalDecision;
  dismissReason: string | null;
  requestId: string;
}>;

/**
 * «Принять» / «Не то» — `agent_proposal_decide_v1`. «Принять» делает обычную команду сотрудника в той же транзакции: при
 * отказе команды предложение остаётся ждать. Неизвестный исход (`unavailable`) повторяется тем же request id.
 */
export async function decideAgentProposal(
  actor: Pick<ActivePlatformActor, "organizationId">,
  command: DecideAgentProposalCommand,
  client?: RpcClient,
): Promise<"accepted" | "dismissed"> {
  if (!UUID.test(actor.organizationId) || !UUID.test(command.suggestionId) || !UUID.test(command.requestId)) {
    throw new AgentProposalError("invalid");
  }
  let response: { data: unknown; error: unknown };
  try {
    response = await (client ?? await defaultClient()).schema("platform").rpc("agent_proposal_decide_v1", {
      p_organization_id: actor.organizationId,
      p_suggestion_id: command.suggestionId,
      p_decision: command.decision,
      p_dismiss_reason: command.decision === "dismiss" ? command.dismissReason : null,
      p_request_id: command.requestId,
    });
  } catch {
    throw new AgentProposalError("unavailable");
  }
  if (response.error) throw new AgentProposalError(agentProposalStatusFromRpcError(response.error));
  // Ответ непонятной формы может идти после записанного решения: исход неизвестен, а не «не вышло».
  const decided = parseAgentProposalDecided(response.data);
  if (!decided) throw new AgentProposalError("unavailable");
  return decided;
}
