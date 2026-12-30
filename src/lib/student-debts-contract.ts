import { parseSalesUuid } from "./platform-sales-register-contract.ts";
import type { SalesEvoRates } from "./sales-evo-rate.ts";

/**
 * «Долги студентов» (миграция 436, `platform.student_debts_v2`): строка — один студент в валюте договора, из дела и «Отчёта продаж»
 * вместе. Строка дела (`kind: "case"`) ведёт в дело, а если у студента есть продажа, оплата берётся большая из двух записей (одни и
 * те же деньги не вычитаются дважды). Строка продажи (`kind: "sale"`) — продажа, у которой дела ещё нет. Деньги — в минимальных
 * единицах; оплата в другой валюте пересчитана базой по «Курсу EVO». Чтение терпимое к новым ключам, но обязательные поля строгие:
 * ответ другой формы — ошибка, а не пустая таблица.
 */
export type StudentDebtRow = Readonly<{
  kind: "case" | "sale";
  /** Дело (строка дела); у строки продажи — null. */
  caseId: string | null;
  /** Продажа студента в «Отчёте продаж», если есть. */
  saleId: string | null;
  /** Имя: у дела — как в деле, у продажи — как записал менеджер; не указано — null. */
  studentName: string | null;
  /** У дела — `student_cases.target_country` как хранится (`CN`, `China` или пусто), у продажи — страна как записана. */
  country: string | null; direction: string | null;
  /** Куратор дела; у продажи без дела — null. */
  curator: string | null;
  currency: string; costMinor: number; paidMinor: number; debtMinor: number;
  /** Есть оплата в другой валюте без «Курса EVO»: в долг она не вычтена. */
  hasUnconvertedPayments: boolean;
}>;
export type StudentDebtTotal = Readonly<{ currency: string; costMinor: number; paidMinor: number; debtMinor: number; rowCount: number }>;
/** Долг по странам назначения (513): страна как записана в деле или продаже, '' — не указана. */
export type StudentDebtCountry = Readonly<{ country: string; currency: string; debtMinor: number }>;
export type StudentDebts = Readonly<{
  rows: readonly StudentDebtRow[]; totals: readonly StudentDebtTotal[]; rowCount: number; truncated: boolean;
  /** null — база ещё не отдаёт разбивку по странам. */
  countryTotals: readonly StudentDebtCountry[] | null;
}>;
export type StudentDebtsRead =
  /** `rates` — «Курс EVO», по которому база пересчитала оплаты в другой валюте; null — курс не прочитан (нет права на отчёт продаж). */
  | Readonly<{ status: "available"; debts: StudentDebts; rates?: SalesEvoRates | null }>
  | Readonly<{ status: "denied" }>
  | Readonly<{ status: "unavailable" }>;

function fail(): never { throw new Error("Student debts are unavailable."); }
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : fail();
}
const text = (value: unknown, max = 500): string => typeof value === "string" && value.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value) ? value : fail();
const optional = (value: unknown): string | null => value === null || value === undefined ? null : text(value);
const optionalId = (value: unknown): string | null => value === null || value === undefined ? null : parseSalesUuid(value) ?? fail();
const money = (value: unknown): number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : fail();
const currency = (value: unknown): string => typeof value === "string" && /^[A-Z]{3}$/.test(value) ? value : fail();

export function parseStudentDebts(raw: unknown, organizationId: string): StudentDebts {
  const r = record(raw);
  if (r.schema_version !== 2 || r.organization_id !== organizationId || typeof r.truncated !== "boolean") fail();
  if (!Array.isArray(r.rows) || r.rows.length > 500 || !Array.isArray(r.totals) || r.totals.length > 20) fail();
  const rows = r.rows.map((item): StudentDebtRow => {
    const row = record(item);
    if (row.kind !== "case" && row.kind !== "sale") fail();
    if (typeof row.has_unconverted_payments !== "boolean") fail();
    const caseId = optionalId(row.case_id); const saleId = optionalId(row.sale_id);
    if (row.kind === "case" ? caseId === null : caseId !== null || saleId === null) fail();
    const costMinor = money(row.cost_minor); const paidMinor = money(row.paid_minor); const debtMinor = money(row.debt_minor);
    if (debtMinor <= 0 || costMinor - paidMinor !== debtMinor) fail();
    return Object.freeze({ kind: row.kind, caseId, saleId, studentName: optional(row.student_name), country: optional(row.country),
      direction: optional(row.direction), curator: optional(row.curator), currency: currency(row.currency), costMinor, paidMinor, debtMinor,
      hasUnconvertedPayments: row.has_unconverted_payments });
  });
  const totals = r.totals.map((item) => {
    const total = record(item);
    return Object.freeze({ currency: currency(total.currency), costMinor: money(total.cost_minor), paidMinor: money(total.paid_minor),
      debtMinor: money(total.debt_minor), rowCount: money(total.row_count) });
  });
  if (new Set(totals.map((total) => total.currency)).size !== totals.length) fail();
  const rowCount = money(r.row_count);
  if (rowCount < rows.length || r.truncated !== (rowCount > rows.length)) fail();
  if (r.country_totals !== undefined && (!Array.isArray(r.country_totals) || r.country_totals.length > 500)) fail();
  const countryTotals = r.country_totals === undefined ? null : Object.freeze((r.country_totals as unknown[]).map((item) => {
    const total = record(item);
    return Object.freeze({ country: text(total.country), currency: currency(total.currency), debtMinor: money(total.debt_minor) });
  }));
  return Object.freeze({ rows: Object.freeze(rows), totals: Object.freeze(totals), rowCount, truncated: r.truncated, countryTotals });
}
