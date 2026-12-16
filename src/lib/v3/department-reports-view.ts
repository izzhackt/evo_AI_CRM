import { admissionsPipelineDirectionOfCountry } from "../admissions-pipeline-steps.ts";
import type { DepartmentStageCount } from "../department-reports-contract.ts";
import { stagePhase, STAGE_PHASE_TITLE, type StagePhase } from "./stages.ts";

/** Фазы дел куратора: шаг дела стоит на доске направления, а доску даёт страна дела (не `program_direction`, это свободный текст).
 * Слово фазы и сколько дел в ней. Шаг вне набора доски в фазу не попадает и в подсказке не называется. */
export type PhaseCount = Readonly<{ phase: Exclude<StagePhase, "sales">; title: string; count: number }>;

export function admissionsPhaseCounts(stages: readonly DepartmentStageCount[]): readonly PhaseCount[] {
  const totals = { admission: 0, visa: 0 };
  for (const one of stages) {
    const phase = stagePhase("admissions", one.stage, admissionsPipelineDirectionOfCountry(one.country));
    if (phase === "admission" || phase === "visa") totals[phase] += one.count;
  }
  return (["admission", "visa"] as const).filter((phase) => totals[phase] > 0)
    .map((phase) => Object.freeze({ phase, title: STAGE_PHASE_TITLE[phase], count: totals[phase] }));
}
