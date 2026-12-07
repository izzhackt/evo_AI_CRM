import type { DepartmentReports, DepartmentSalesRow, DepartmentStageCount } from "../department-reports-contract.ts";
import { stagePhase, STAGE_PHASE_TITLE, type StagePhase } from "./stages.ts";
import type { TelephonyReportState } from "./telephony-report.ts";

/** Фазы дела куратора: слово фазы и сколько дел в ней. Шаг вне набора доски в фазу не попадает и в подсказке не называется. */
export type PhaseCount = Readonly<{ phase: Exclude<StagePhase, "sales">; title: string; count: number }>;

export function admissionsPhaseCounts(stages: readonly DepartmentStageCount[]): readonly PhaseCount[] {
  const totals = { admission: 0, visa: 0 };
  for (const one of stages) {
    const phase = stagePhase("admissions", one.stage, one.direction);
    if (phase === "admission" || phase === "visa") totals[phase] += one.count;
  }
  return (["admission", "visa"] as const).filter((phase) => totals[phase] > 0)
    .map((phase) => Object.freeze({ phase, title: STAGE_PHASE_TITLE[phase], count: totals[phase] }));
}

export type SalesDepartmentRow = Readonly<{
  membershipId: string; name: string | null; leadsOpen: number; leadsNew: number;
  /** null — звонков по сотруднику нет в ответе (телефония выключена или не загрузилась): колонка этого не рисует. */
  calls: Readonly<{ total: number; answered: number }> | null;
}>;
export type SalesDepartmentView = Readonly<{
  rows: readonly SalesDepartmentRow[];
  /** `off` — колонки «Звонки» нет вовсе; `unavailable` — колонка есть, но чтение не удалось; `ready` — числа из отчёта по звонкам. */
  calls: "off" | "unavailable" | "ready";
}>;

/** Строки «Продаж»: сотрудники с лидами и сотрудники со звонками периода; звонки берутся из отчёта телефонии как есть. */
export function salesDepartmentView(sales: DepartmentReports["sales"], telephony: TelephonyReportState): SalesDepartmentView {
  const rows = new Map<string, SalesDepartmentRow>();
  const base = (row: DepartmentSalesRow): SalesDepartmentRow => ({ ...row, calls: null });
  for (const row of sales) rows.set(row.membershipId, base(row));
  if (telephony.status === "ready") {
    for (const manager of telephony.report.managers) {
      const calls = { total: manager.calls.in + manager.calls.out, answered: manager.answered.in + manager.answered.out };
      const known = rows.get(manager.membershipId);
      if (known) rows.set(manager.membershipId, { ...known, calls });
      else if (calls.total > 0) rows.set(manager.membershipId, { membershipId: manager.membershipId, name: manager.name, leadsOpen: 0, leadsNew: 0, calls });
      }
    for (const [id, row] of rows) if (row.calls === null) rows.set(id, { ...row, calls: { total: 0, answered: 0 } });
  }
  const ordered = [...rows.values()].sort((a, b) => b.leadsOpen - a.leadsOpen || (a.name ?? "").localeCompare(b.name ?? "", "ru"));
  return { rows: ordered, calls: telephony.status };
}
