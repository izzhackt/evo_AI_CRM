/**
 * «Получено за месяц» (миграция 445, `platform.reports_month_received_v1`): деньги студентов за календарный месяц по каждой валюте
 * отдельно, из дел и «Отчёта продаж» вместе — у продажи и её дела берётся большая из двух записей. Суммы — в минимальных единицах
 * строкой (как пришли из базы), валюты не пересчитываются и не складываются. Чтение терпимое к новым ключам, обязательные поля строгие:
 * ответ другой формы — ошибка, а не ноль.
 */
export type MonthReceivedTotal = Readonly<{ currency: string; receivedMinor: string; studentCount: number }>;
export type MonthReceived = Readonly<{ year: number; month: number; totals: readonly MonthReceivedTotal[] }>;
export type MonthReceivedRead =
  | Readonly<{ status: "available"; received: MonthReceived }>
  | Readonly<{ status: "denied" }>
  | Readonly<{ status: "unavailable" }>;

function fail(): never { throw new Error("Month received is unavailable."); }
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : fail();
}

export function parseMonthReceived(raw: unknown, organizationId: string, year: number, month: number): MonthReceived {
  const r = record(raw);
  if (r.schema_version !== 1 || r.organization_id !== organizationId || r.year !== year || r.month !== month) fail();
  if (!Array.isArray(r.totals) || r.totals.length > 20) fail();
  const seen = new Set<string>();
  const totals = r.totals.map((item): MonthReceivedTotal => {
    const t = record(item);
    const currency = typeof t.currency === "string" && /^[A-Z]{3}$/.test(t.currency) ? t.currency : fail();
    const receivedMinor = typeof t.received_minor === "string" && /^[1-9][0-9]{0,17}$/.test(t.received_minor) ? t.received_minor : fail();
    const studentCount = typeof t.student_count === "number" && Number.isSafeInteger(t.student_count) && t.student_count > 0 ? t.student_count : fail();
    if (seen.has(currency)) fail();
    seen.add(currency);
    return Object.freeze({ currency, receivedMinor, studentCount });
  });
  return Object.freeze({ year, month, totals: Object.freeze(totals) });
}
