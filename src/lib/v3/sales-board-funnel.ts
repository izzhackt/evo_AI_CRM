/**
 * Воронка раздела «Динамика по дням» «Отчёта продаж» — по определению доски
 * продаж (Э3, 26.09.2026): рабочие этапы и «Переданы» из того же чтения, что
 * у доски (`readPipelineLeads`: переданный лид — колонка «Переданы», а не
 * свой старый этап). Прежняя воронка Главной считала этап `stage_key` и
 * показывала переданного лида «Новым» — одно дело, два числа. Лид первого
 * этапа без ответственного — отдельная строка «Неразобранное», а не «Лид
 * распределён» (владелец 28.12.2026).
 *
 * Чистая функция: по ней рисует раздел и проверяет unit-тест.
 */
import type { PipelineLead, PipelineStage } from "../../components/staff/Pipeline.tsx";
import { countedLeads, isSalesUnsorted, SALES_UNSORTED_TITLE } from "../sales-pipeline-steps.ts";

export type SalesBoardFunnel =
  | Readonly<{
      status: "available";
      stages: readonly Readonly<{ key: string; name: string; value: number }>[];
      /** В работе — как число в заголовке доски: всё, кроме «Переданы». */
      working: number;
    }>
  /** Чтение доски упёрлось в предел: чисел нет, а не заниженные числа. */
  | Readonly<{ status: "truncated" }>;

type FunnelLead = Pick<PipelineLead, "stageKey" | "isTest"> & Readonly<{ workflow: Pick<PipelineLead["workflow"], "currentOwnerMembershipId"> }>;

export function salesBoardFunnel(
  read: Readonly<{ leads: readonly FunnelLead[]; truncated: boolean }>,
  stages: readonly PipelineStage[],
): SalesBoardFunnel {
  if (read.truncated) return Object.freeze({ status: "truncated" });
  const counts = new Map<string, number>();
  let unsorted = 0;
  for (const lead of read.leads) {
    if (!stages.some((stage) => stage.key === lead.stageKey)) throw new Error("Sales board returned a lead outside its stages.");
    if (lead.isTest) continue;
    if (isSalesUnsorted(lead.stageKey, lead.workflow.currentOwnerMembershipId)) unsorted += 1;
    else counts.set(lead.stageKey, (counts.get(lead.stageKey) ?? 0) + 1);
  }
  return Object.freeze({
    status: "available",
    // «Неразобранное» — только когда такие есть: ролям, которым лид без ответственного не открыт, «0» было бы неправдой.
    stages: Object.freeze([
      ...(unsorted > 0 ? [Object.freeze({ key: "unsorted", name: SALES_UNSORTED_TITLE, value: unsorted })] : []),
      ...stages.map((stage) => Object.freeze({ key: stage.key, name: stage.title, value: counts.get(stage.key) ?? 0 })),
    ]),
    working: countedLeads(read.leads.filter((lead) => lead.stageKey !== "handed_off")),
  });
}
