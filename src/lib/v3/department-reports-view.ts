import { admissionsPipelineDirectionOfCountry } from "../admissions-pipeline-steps.ts";
import type { DepartmentReports, DepartmentStageCount } from "../department-reports-contract.ts";
import { stagePhase, STAGE_PHASE_TITLE, type StagePhase } from "./stages.ts";
import type { TelephonyReportState } from "./telephony-report.ts";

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

/** Менеджер из «Отчёта продаж» за месяц: подпись сведена к ключу; `membershipId` — сотрудник, если владелец сопоставил подпись («Менеджеры в отчёте»). */
export type RegisterManager = Readonly<{ key: string; name: string; count: number; membershipId: string | null }>;

export type SalesDepartmentRow = Readonly<{
  id: string; name: string | null;
  /** Продаж за месяц; null — сотрудник без сопоставленной подписи: его продаж отчёт не знает. */
  sales: number | null;
  /** null — подпись не сопоставлена с сотрудником: лидов и звонков у неё нет. */
  leadsOpen: number | null;
  calls: Readonly<{ total: number; answered: number }> | null;
}>;
export type SalesDepartmentView = Readonly<{
  rows: readonly SalesDepartmentRow[];
  /** `off` — колонки «Звонки» нет; `unavailable` — чтение не удалось; `ready` — числа из отчёта по звонкам. */
  calls: "off" | "unavailable" | "ready";
  /** false — «Отчёт продаж» не прочитался: колонки продаж нет. */
  salesShown: boolean;
}>;

/**
 * Строки «Продаж»: менеджеры из «Отчёта продаж» (продажи месяца) плюс сотрудники с лидами или звонками, у которых продаж нет.
 * Лиды и звонки приходят только по сотруднику, поэтому у несопоставленной подписи там прочерк, а не ноль.
 */
export function salesDepartmentView(
  owners: DepartmentReports["sales"],
  register: readonly RegisterManager[] | null,
  telephony: TelephonyReportState,
): SalesDepartmentView {
  const ready = telephony.status === "ready";
  const callsOf = new Map<string, { total: number; answered: number }>();
  if (telephony.status === "ready") {
    for (const m of telephony.report.managers) callsOf.set(m.membershipId, { total: m.calls.in + m.calls.out, answered: m.answered.in + m.answered.out });
  }
  const ownerOf = new Map(owners.map((row) => [row.membershipId, row]));
  const calls = (id: string | null) => (id && ready ? callsOf.get(id) ?? { total: 0, answered: 0 } : null);
  const rows: SalesDepartmentRow[] = [];
  const used = new Set<string>();
  for (const manager of register ?? []) {
    const id = manager.membershipId;
    if (id) used.add(id);
    rows.push({ id: manager.key, name: manager.name, sales: manager.count, leadsOpen: id ? ownerOf.get(id)?.leadsOpen ?? 0 : null, calls: calls(id) });
  }
  const extra = new Map<string, string | null>();
  for (const owner of owners) if (!used.has(owner.membershipId) && owner.leadsOpen + owner.leadsNew > 0) extra.set(owner.membershipId, owner.name);
  if (telephony.status === "ready") {
    for (const m of telephony.report.managers) if (!used.has(m.membershipId) && !extra.has(m.membershipId) && (callsOf.get(m.membershipId)?.total ?? 0) > 0) extra.set(m.membershipId, m.name);
  }
  for (const [id, name] of extra) rows.push({ id, name, sales: null, leadsOpen: ownerOf.get(id)?.leadsOpen ?? 0, calls: calls(id) });
  rows.sort((a, b) => (b.sales ?? -1) - (a.sales ?? -1) || (b.leadsOpen ?? -1) - (a.leadsOpen ?? -1) || (a.name ?? "").localeCompare(b.name ?? "", "ru"));
  return { rows, calls: telephony.status, salesShown: register !== null };
}
