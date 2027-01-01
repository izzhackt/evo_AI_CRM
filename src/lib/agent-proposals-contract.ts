/**
 * «Предложения агента по делу», которые принимает человек (миграция platform_ai_agent_curator_tools): разбор ответов RPC
 * сотрудника `agent_case_proposals_v1` и `agent_proposal_decide_v1`. Чистые функции без ввода-вывода. Права и устаревание
 * решает база, здесь только чтение формы ответа: незнакомый вид предложения пропускается (его разберёт новая версия),
 * а неузнаваемая запись знакомого вида — это «не прочитано», а не «предложений нет».
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/u;
// Не меньше пределов базы: пункт документов до 500 знаков, вуз и программа до 300.
const SLOT_LABEL_MAX = 500;
const CATALOG_NAME_MAX = 300;

export const AGENT_PROPOSAL_KINDS = ["document_review", "document_deadline", "university", "stage"] as const;
export type AgentProposalKind = (typeof AGENT_PROPOSAL_KINDS)[number];

type Base = Readonly<{ id: string; agentTitle: string | null; reason: string; current: boolean }>;

export type AgentProposal =
  | (Base & Readonly<{ kind: "document_review"; slotLabel: string; decision: "approved" | "correction_required"; remark: string | null }>)
  | (Base & Readonly<{ kind: "document_deadline"; dueOn: string; slotLabels: readonly string[] }>)
  | (Base & Readonly<{ kind: "university"; institution: string; program: string; degree: string | null; country: string | null }>)
  | (Base & Readonly<{ kind: "stage"; stage: string; fromStage: string; country: string | null }>);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number): string | null =>
  typeof value === "string" && value.trim().length > 0 && [...value].length <= max ? value.replace(/\s+/gu, " ").trim() : null;

function parseItem(value: Record<string, unknown>, kind: AgentProposalKind): AgentProposal | null {
  const id = typeof value.suggestion_id === "string" && UUID.test(value.suggestion_id) ? value.suggestion_id : null;
  const reason = text(value.reason, 300);
  const detail = isRecord(value.detail) ? value.detail : null;
  if (!id || !reason || !detail) return null;
  const base = { id, agentTitle: text(value.agent_title, 200), reason, current: detail.current === true };
  if (kind === "document_review") {
    const slotLabel = text(detail.slot_label, SLOT_LABEL_MAX);
    const decision = detail.decision;
    if (!slotLabel || (decision !== "approved" && decision !== "correction_required")) return null;
    return Object.freeze({ ...base, kind, slotLabel, decision, remark: text(detail.remark, 500) });
  }
  if (kind === "document_deadline") {
    const dueOn = typeof detail.due_on === "string" && ISO_DAY.test(detail.due_on) ? detail.due_on : null;
    const labels = Array.isArray(detail.slot_labels) ? detail.slot_labels.map((item) => text(item, SLOT_LABEL_MAX)) : null;
    if (!dueOn || !labels || labels.some((item) => item === null)) return null;
    return Object.freeze({ ...base, kind, dueOn, slotLabels: Object.freeze(labels as string[]) });
  }
  if (kind === "university") {
    const institution = text(detail.institution_name, CATALOG_NAME_MAX);
    const program = text(detail.program_name, CATALOG_NAME_MAX);
    if (!institution || !program) return null;
    return Object.freeze({ ...base, kind, institution, program, degree: text(detail.degree, 40), country: text(detail.country, 80) });
  }
  const stage = text(detail.stage, 40);
  const fromStage = text(detail.from_stage, 40);
  if (!stage || !fromStage) return null;
  return Object.freeze({ ...base, kind, stage, fromStage, country: text(detail.country, 80) });
}

/** Ответ `agent_case_proposals_v1`. null — форма ответа неузнаваема. */
export function parseAgentCaseProposals(value: unknown): readonly AgentProposal[] | null {
  if (!Array.isArray(value)) return null;
  const proposals: AgentProposal[] = [];
  for (const item of value) {
    if (!isRecord(item)) return null;
    const kind = AGENT_PROPOSAL_KINDS.find((candidate) => candidate === item.kind);
    if (!kind) continue;
    const parsed = parseItem(item, kind);
    if (!parsed) return null;
    proposals.push(parsed);
  }
  return Object.freeze(proposals);
}

export type AgentProposalDecision = "accept" | "dismiss";
export type AgentProposalStatus =
  | "accepted" | "dismissed" | "invalid" | "forbidden" | "preview" | "off_board" | "stale" | "gone" | "request_conflict"
  | "file_unavailable" | "notification_unavailable" | "unavailable";

/** Ответ `agent_proposal_decide_v1`: достаточно итога; подробности квитанции экрану не нужны (страница перечитывается). */
export function parseAgentProposalDecided(value: unknown): "accepted" | "dismissed" | null {
  if (!isRecord(value)) return null;
  return value.status === "accepted" || value.status === "dismissed" ? value.status : null;
}

/** Ошибка решения → честный итог: тексты команд сотрудника те же, что разбирает проверка документа и доска. */
export function agentProposalStatusFromRpcError(error: unknown): Exclude<AgentProposalStatus, "accepted" | "dismissed" | "preview" | "off_board"> {
  if (!isRecord(error)) return "unavailable";
  const code = typeof error.code === "string" ? error.code : null;
  const message = typeof error.message === "string" ? error.message.trim() : "";
  if (code === "42501") return "forbidden";
  if (message === "agent_suggestion_not_pending") return "gone";
  if (code === "PT409" || message === "agent_suggestion_stale" || message === "Only the current submitted document version can be reviewed"
    || message === "Removed document slots are immutable") return "stale";
  if (message === "Student Portal notification publication is disabled"
    || message === "Negative document review requires one live Student Portal recipient") return "notification_unavailable";
  if (message === "Approval requires verified integrity and clean malware state"
    || message === "A verified ClamAV proof is required for approval") return "file_unavailable";
  if ((code === "22023" || code === "23505") && /request_id|request_conflict/u.test(message)) return "request_conflict";
  if (code === "22023") return "invalid";
  return "unavailable";
}
