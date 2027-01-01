import { parseSalesUuid } from "./platform-sales-register-contract.ts";
import { parseSalesEvoRates, type SalesEvoRates } from "./sales-evo-rate.ts";

/**
 * График платежей активных дел (миграция 513, `platform.finance_schedule_v1`): по каждой валюте отдельно — просрочено (срок раньше
 * сегодняшнего дня по Бишкеку), ждём за 30 дней и без срока; то же по странам; и с кем говорить на этой неделе. Суммы — в минимальных
 * единицах, валюты не пересчитываются: «Курс EVO» приходит рядом. Чтение терпимое к новым ключам, обязательные поля строгие: ответ
 * другой формы — ошибка, а не ноль.
 */
export type FinanceScheduleTotal = Readonly<{ currency: string; overdueMinor: number; expectedMinor: number; undatedMinor: number }>;
export type FinanceScheduleCountry = Readonly<{ country: string; currency: string; overdueMinor: number; expectedMinor: number }>;
export type FinanceScheduleTalk = Readonly<{
  caseId: string; studentName: string | null; curator: string | null; currency: string; amountMinor: number;
  /** День срока, `YYYY-MM-DD`; раньше `today` — просрочено. */
  dueOn: string;
}>;
export type FinanceSchedule = Readonly<{
  today: string; horizonDays: number; soonDays: number;
  totals: readonly FinanceScheduleTotal[];
  byCountry: readonly FinanceScheduleCountry[];
  talk: readonly FinanceScheduleTalk[];
  talkCount: number;
  /** Студенты с просрочкой и с платежом в ближайшие 30 дней: каждый один раз, в какой бы валюте ни был. */
  overdueStudents: number; expectedStudents: number;
  nextDueOn: string | null;
  rates: SalesEvoRates | null;
}>;
export type FinanceScheduleRead =
  | Readonly<{ status: "available"; schedule: FinanceSchedule }>
  | Readonly<{ status: "denied" }>
  | Readonly<{ status: "unavailable" }>;

function fail(): never { throw new Error("Finance schedule is unavailable."); }
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : fail();
}
function list(value: unknown, max: number): Record<string, unknown>[] {
  return Array.isArray(value) && value.length <= max ? value.map(record) : fail();
}
const count = (value: unknown): number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : fail();
const currency = (value: unknown): string => typeof value === "string" && /^[A-Z]{3}$/.test(value) ? value : fail();
const day = (value: unknown): string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) ? value : fail();
const text = (value: unknown): string => typeof value === "string" && value.length <= 500 ? value : fail();
const optional = (value: unknown): string | null => value === null || value === undefined ? null : text(value);

export function parseFinanceSchedule(raw: unknown, organizationId: string): FinanceSchedule {
  const r = record(raw);
  if (r.schema_version !== 1 || r.organization_id !== organizationId) fail();
  const totals = list(r.totals, 20).map((t) => Object.freeze({ currency: currency(t.currency), overdueMinor: count(t.overdue_minor),
    expectedMinor: count(t.expected_minor), undatedMinor: count(t.undated_minor) }));
  if (new Set(totals.map((t) => t.currency)).size !== totals.length) fail();
  const byCountry = list(r.by_country, 500).map((c) => Object.freeze({ country: text(c.country), currency: currency(c.currency),
    overdueMinor: count(c.overdue_minor), expectedMinor: count(c.expected_minor) }));
  // Не больше 100 просроченных и 100 ближайших.
  const talk = list(r.talk, 200).map((item) => {
    const amountMinor = count(item.amount_minor);
    if (amountMinor === 0) fail();
    return Object.freeze({ caseId: parseSalesUuid(item.case_id) ?? fail(), studentName: optional(item.student_name),
      curator: optional(item.curator), currency: currency(item.currency), amountMinor, dueOn: day(item.due_on) });
  });
  const talkCount = count(r.talk_count);
  if (talkCount < talk.length) fail();
  return Object.freeze({
    today: day(r.today), horizonDays: count(r.horizon_days), soonDays: count(r.soon_days),
    totals: Object.freeze(totals), byCountry: Object.freeze(byCountry), talk: Object.freeze(talk), talkCount,
    overdueStudents: count(r.overdue_students), expectedStudents: count(r.expected_students),
    nextDueOn: r.next_due_on === null || r.next_due_on === undefined ? null : day(r.next_due_on),
    // Курс необязателен: без него суммы в сомах не показываются, остальное читается.
    rates: parseSalesEvoRates(r.rates),
  });
}
