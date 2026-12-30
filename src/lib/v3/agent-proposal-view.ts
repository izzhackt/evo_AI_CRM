/**
 * Что сотрудник видит в строке предложения агента: готовые слова вместо ключей базы. Этапы — подписи доски страны дела
 * (`src/content/pipelines/admissions`), как на доске; шага, которого на доске этой страны нет, принять нельзя — то же
 * правило, что у перетаскивания карточки (`isStageOnBoard`).
 */
import type { AgentProposal } from "../agent-proposals-contract.ts";
import { admissionsPipelineConfig, admissionsPipelineDirectionOfCountry, isStageOnBoard, pipelineStepsFor } from "../admissions-pipeline-steps.ts";
import { UNIVERSITY_LEVEL_LABELS, type UniversityLevel } from "../platform-university-catalog.ts";
import { studyCountryName } from "../study-countries.ts";
import { agentProposalWords as words } from "./wording.ts";

export type AgentProposalView = Readonly<{
  id: string;
  kind: AgentProposal["kind"];
  agentTitle: string | null;
  /** «Что предлагается» одной строкой. */
  title: string;
  /** Вторая строка: замечание студенту, программа или перечень пунктов. */
  note: string | null;
  /** Срок (дата `YYYY-MM-DD`): пишется на экране словом дня, как в очередях. */
  dueOn: string | null;
  reason: string;
  /** Почему «Принять» нельзя (остаётся только «Не то»); null — можно. */
  blocked: string | null;
}>;

/** Доска страны дела и подписи её шагов; для шага не с этой доски — подпись общей доски, иначе «другой этап». */
function stageLabel(stage: string, board: string | null): string {
  const found = pipelineStepsFor(board).find((step) => step.key === stage)
    ?? admissionsPipelineConfig(null).steps.find((step) => step.key === stage);
  return found ? `«${found.label}»` : words.unknownStage;
}

function labelList(labels: readonly string[]): string {
  const shown = labels.slice(0, 2).map((label) => `«${label}»`).join(", ");
  return labels.length > 2 ? `${shown} ${words.more} ${labels.length - 2}` : shown;
}

/** Действие со стадией можно принять, только если такой шаг есть на доске страны дела. */
export function proposalStageOnBoard(proposal: Extract<AgentProposal, { kind: "stage" }>): boolean {
  return isStageOnBoard(proposal.stage, admissionsPipelineDirectionOfCountry(proposal.country));
}

export function agentProposalView(proposal: AgentProposal): AgentProposalView {
  const base = { id: proposal.id, kind: proposal.kind, agentTitle: proposal.agentTitle, reason: proposal.reason, note: null, dueOn: null,
    blocked: proposal.current ? null : words.outdated } as const;
  if (proposal.kind === "document_review") {
    const approve = proposal.decision === "approved";
    return Object.freeze({
      ...base,
      title: `${approve ? words.approve : words.correction}: «${proposal.slotLabel}»`,
      note: !approve && proposal.remark ? `${words.remark}: ${proposal.remark}` : null,
    });
  }
  if (proposal.kind === "document_deadline") {
    return Object.freeze({ ...base, title: words.deadline, note: labelList(proposal.slotLabels), dueOn: proposal.dueOn });
  }
  if (proposal.kind === "university") {
    const degree = proposal.degree ? UNIVERSITY_LEVEL_LABELS[proposal.degree as UniversityLevel] ?? null : null;
    const country = proposal.country ? studyCountryName(proposal.country) : null;
    return Object.freeze({
      ...base,
      title: `${words.university}: ${proposal.institution}`,
      note: [proposal.program, degree, country].filter((part): part is string => part !== null).join(" · "),
    });
  }
  const board = admissionsPipelineDirectionOfCountry(proposal.country);
  return Object.freeze({
    ...base,
    title: `${words.stage}: ${stageLabel(proposal.fromStage, board)} → ${stageLabel(proposal.stage, board)}`,
    blocked: proposalStageOnBoard(proposal) ? base.blocked : words.offBoard,
  });
}
