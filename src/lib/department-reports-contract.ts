import { parseSalesUuid } from "./platform-sales-register-contract.ts";

/**
 * «Отделы» («Отчёты», миграция 411, `platform.department_reports_v1`): числа по сотрудникам, без имён студентов.
 * Продажи — лиды сотрудника (в работе сейчас, новые за период); Поступление — дела куратора, их шаги доски, просроченные задачи и
 * документы на проверке. Чтение терпимое: лишние ключи игнорируются, чтобы новое поле базы не ломало уже выпущенную страницу;
 * недостающее или кривое поле — ошибка, а не нулевая строка.
 */
export type DepartmentSalesRow = Readonly<{ membershipId: string; name: string | null; leadsOpen: number; leadsNew: number }>;
export type DepartmentStageCount = Readonly<{ /** `student_cases.target_country` как хранится (код или слово); доску направления выводит страница. */ country: string | null; stage: string; count: number }>;
export type DepartmentAdmissionsRow = Readonly<{
  membershipId: string; name: string | null; casesOpen: number; stages: readonly DepartmentStageCount[];
  tasksOverdue: number; documentsWaiting: number;
}>;
export type DepartmentReports = Readonly<{
  from: string; to: string; leadsOpenTotal: number; leadsOpenOwned: number; sales: readonly DepartmentSalesRow[]; admissions: readonly DepartmentAdmissionsRow[];
}>;
export type DepartmentReportsRead =
  | Readonly<{ status: "available"; reports: DepartmentReports }>
  | Readonly<{ status: "denied" }>
  | Readonly<{ status: "unavailable" }>;

const MAX_ROWS = 500;
function fail(): never { throw new Error("Department reports are unavailable."); }
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : fail();
}
const count = (value: unknown): number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 10_000_000 ? value : fail();
const day = (value: unknown): string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : fail();
const text = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  return typeof value === "string" && value.length <= 300 && !/[\u0000-\u001f\u007f]/.test(value) ? value : fail();
};
const list = (value: unknown): unknown[] => Array.isArray(value) && value.length <= MAX_ROWS ? value : fail();

export function parseDepartmentReports(raw: unknown, organizationId: string, period: Readonly<{ from: string; to: string }>): DepartmentReports {
  const r = record(raw);
  if (r.schema_version !== 1 || r.organization_id !== organizationId || r.from !== period.from || r.to !== period.to) fail();
  const sales = list(r.sales).map((item) => {
    const row = record(item);
    return Object.freeze({ membershipId: parseSalesUuid(row.membership_id) ?? fail(), name: text(row.name), leadsOpen: count(row.leads_open), leadsNew: count(row.leads_new) });
  });
  const admissions = list(r.admissions).map((item) => {
    const row = record(item);
    const stages = list(row.stages).map((one) => {
      const stage = record(one);
      if (typeof stage.stage !== "string" || stage.stage.length === 0 || stage.stage.length > 64) fail();
      return Object.freeze({ country: text(stage.country), stage: stage.stage, count: count(stage.count) });
    });
    const casesOpen = count(row.cases_open);
    if (stages.reduce((sum, one) => sum + one.count, 0) > casesOpen) fail();
    return Object.freeze({ membershipId: parseSalesUuid(row.membership_id) ?? fail(), name: text(row.name), casesOpen,
      stages: Object.freeze(stages), tasksOverdue: count(row.tasks_overdue), documentsWaiting: count(row.documents_waiting) });
  });
  const leadsOpenTotal = count(r.leads_open_total), leadsOpenOwned = count(r.leads_open_owned);
  if (leadsOpenOwned > leadsOpenTotal) fail();
  return Object.freeze({ from: day(r.from), to: day(r.to), leadsOpenTotal, leadsOpenOwned, sales: Object.freeze(sales), admissions: Object.freeze(admissions) });
}
