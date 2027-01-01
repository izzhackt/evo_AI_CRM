import type { FinanceScheduleRead } from "../finance-dashboard-contract.ts";
import { kgsHint } from "../money-kgs.ts";
import type { MonthReceivedRead } from "../month-received-contract.ts";
import { salesRateText, type SalesEvoRates } from "../sales-evo-rate.ts";
import type { StudentDebtsRead } from "../student-debts-contract.ts";
import { isStaffDirection, STAFF_DIRECTIONS, staffDirectionLabel, studyCountryDirection, studyCountryFromText, type StaffDirection } from "../study-countries.ts";
import { MONTHS } from "./reports-overview.ts";

/**
 * Дашборд «Финансового отчёта» (владелец 31.12.2026): получено за месяц, ждём по графику, просрочено, долги по валютам, что по
 * направлениям и с кем говорить сегодня. Все числа — из готовых чтений базы («Получено» 445, «Долги» 436, график `finance_schedule_v1`), здесь они
 * только раскладываются по экрану. Валюты не складываются; сумма в сомах — подсказка по «Курсу EVO», он назван рядом.
 * Блок, чьё чтение не удалось, говорит об этом, а не рисует ноль.
 */

/** Сумма в одной валюте, минимальные единицы. «SOM» и «KGS» — одни и те же сомы (правило `money-kgs`). */
export type Money = Readonly<{ currency: string; minor: number }>;
export type Failed = Readonly<{ status: "failed" }>;
/** `soms` — «≈ N сом» по курсу EVO; null — всё и так в сомах или курса нет. */
export type MoneyBlock = Readonly<{ status: "ready"; lines: readonly Money[]; soms: string | null }>;
export type DirectionKey = StaffDirection | "other" | "unknown";
/** null в колонке — это чтение не удалось. */
export type DirectionRow = Readonly<{
  key: DirectionKey; label: string;
  received: readonly Money[] | null; expected: readonly Money[] | null; overdue: readonly Money[] | null; debt: readonly Money[] | null;
}>;
export type TalkRow = Readonly<{
  id: string; caseId: string; student: string; curator: string | null; amount: Money; dueOn: string;
  /** Дней до срока от сегодня; меньше нуля — просрочено. */
  days: number;
}>;
export type DebtLine = Readonly<{ currency: string; debtMinor: number; costMinor: number; paidMinor: number; rowCount: number }>;

export type FinanceDashboard = Readonly<{
  month: string;
  received: MoneyBlock | Failed;
  /** `days` — на сколько дней вперёд смотрит график (из базы). */
  expected: (MoneyBlock & Readonly<{ days: number; students: number; undated: readonly Money[] }>) | Failed;
  overdue: (MoneyBlock & Readonly<{ students: number }>) | Failed;
  debt: Readonly<{ status: "ready"; lines: readonly DebtLine[]; soms: string | null }> | Failed;
  talk: Readonly<{ status: "ready"; rows: readonly TalkRow[]; total: number; soonDays: number; nextDueOn: string | null; undated: readonly Money[] }> | Failed;
  directions: readonly DirectionRow[];
  /** Какая-то из колонок направлений не прочитана: пустой список тогда не значит «ничего нет». */
  directionsPartial: boolean;
  rateLine: string | null;
}>;

const FAILED: Failed = Object.freeze({ status: "failed" });
const som = (currency: string) => (currency === "SOM" ? "KGS" : currency);

/** Одна строка на валюту (SOM вместе с KGS), по алфавиту; нулевых строк нет. */
function merge(lines: readonly Money[]): Money[] {
  const sums = new Map<string, number>();
  for (const line of lines) sums.set(som(line.currency), (sums.get(som(line.currency)) ?? 0) + line.minor);
  return [...sums].filter(([, minor]) => minor !== 0).map(([currency, minor]) => ({ currency, minor })).sort((a, b) => a.currency.localeCompare(b.currency));
}

const soms = (lines: readonly Money[], rates: SalesEvoRates | null) => kgsHint(lines.map((line) => ({ currency: line.currency, minor: String(line.minor) })), rates);
const block = (lines: readonly Money[], rates: SalesEvoRates | null): MoneyBlock => ({ status: "ready", lines, soms: soms(lines, rates) });

/** Направление по записанной стране (дело — код, продажа — слова); «Италия/Чехия» — одна Европа, разные направления — «Другое». */
export function directionOfCountry(raw: string): DirectionKey {
  const parts = raw.split(/[/,;+]/u).map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return "unknown";
  const keys = new Set(parts.map((part): DirectionKey => {
    const upper = part.toUpperCase();
    if (isStaffDirection(upper)) return upper;
    if (part.toLowerCase() === "европа") return "EUROPE";
    return studyCountryDirection(studyCountryFromText(part)) ?? "other";
  }));
  return keys.size === 1 ? [...keys][0] : "other";
}

type Column = ReadonlyMap<DirectionKey, readonly Money[]> | null;
function column(items: readonly Readonly<{ country: string; currency: string; minor: number }>[] | null): Column {
  if (items === null) return null;
  const rows = new Map<DirectionKey, Money[]>();
  for (const item of items) {
    const key = directionOfCountry(item.country);
    rows.set(key, [...(rows.get(key) ?? []), { currency: item.currency, minor: item.minor }]);
  }
  return new Map([...rows].map(([key, lines]) => [key, merge(lines)]));
}
const cell = (source: Column, key: DirectionKey) => (source === null ? null : source.get(key) ?? []);
const directionLabel = (key: DirectionKey) => (key === "other" ? "Другое" : key === "unknown" ? "Не указана" : staffDirectionLabel(key) ?? key);

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

export function financeDashboard(input: Readonly<{
  /** Сегодня по поясу организации, `YYYY-MM-DD`. */
  today: string;
  received: MonthReceivedRead;
  debts: StudentDebtsRead;
  schedule: FinanceScheduleRead;
}>): FinanceDashboard {
  const schedule = input.schedule.status === "available" ? input.schedule.schedule : null;
  const received = input.received.status === "available" ? input.received.received : null;
  const debts = input.debts.status === "available" ? input.debts.debts : null;
  // Курс приходит вместе с графиком (его видит и бухгалтер без «Отчёта продаж»), иначе — с долгами.
  const rates = schedule?.rates ?? (input.debts.status === "available" ? input.debts.rates ?? null : null);

  const receivedLines = merge((received?.totals ?? []).map((t) => ({ currency: t.currency, minor: Number(t.receivedMinor) })));
  const expectedLines = merge((schedule?.totals ?? []).map((t) => ({ currency: t.currency, minor: t.expectedMinor })));
  const overdueLines = merge((schedule?.totals ?? []).map((t) => ({ currency: t.currency, minor: t.overdueMinor })));
  const undated = merge((schedule?.totals ?? []).map((t) => ({ currency: t.currency, minor: t.undatedMinor })));

  const debtByCurrency = new Map<string, DebtLine>();
  for (const total of debts?.totals ?? []) {
    const key = som(total.currency);
    const line = debtByCurrency.get(key) ?? { currency: key, debtMinor: 0, costMinor: 0, paidMinor: 0, rowCount: 0 };
    debtByCurrency.set(key, { currency: key, debtMinor: line.debtMinor + total.debtMinor, costMinor: line.costMinor + total.costMinor,
      paidMinor: line.paidMinor + total.paidMinor, rowCount: line.rowCount + total.rowCount });
  }
  const debtLines = [...debtByCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency));

  const columns = {
    received: column(received?.byCountry?.map((c) => ({ country: c.country, currency: c.currency, minor: Number(c.receivedMinor) })) ?? null),
    expected: column(schedule ? schedule.byCountry.map((c) => ({ country: c.country, currency: c.currency, minor: c.expectedMinor })) : null),
    overdue: column(schedule ? schedule.byCountry.map((c) => ({ country: c.country, currency: c.currency, minor: c.overdueMinor })) : null),
    debt: column(debts?.countryTotals?.map((c) => ({ country: c.country, currency: c.currency, minor: c.debtMinor })) ?? null),
  };
  const directions = ([...STAFF_DIRECTIONS, "other", "unknown"] as DirectionKey[])
    .map((key): DirectionRow => ({ key, label: directionLabel(key), received: cell(columns.received, key), expected: cell(columns.expected, key),
      overdue: cell(columns.overdue, key), debt: cell(columns.debt, key) }))
    .filter((row) => [row.received, row.expected, row.overdue, row.debt].some((value) => value !== null && value.length > 0));

  // Курс называется всегда, когда он прочитан (как на списке долгов): долг мог пересчитать оплату и без «≈ сом» сверху.
  const shown = [...receivedLines, ...expectedLines, ...overdueLines, ...debtLines].map((line) => line.currency);
  const rateLine = rates ? salesRateText(rates, true, shown) : null;

  return {
    month: MONTHS[Number(input.today.slice(5, 7)) - 1],
    received: received ? block(receivedLines, rates) : FAILED,
    expected: schedule ? { ...block(expectedLines, rates), days: schedule.horizonDays, students: schedule.expectedStudents, undated } : FAILED,
    overdue: schedule ? { ...block(overdueLines, rates), students: schedule.overdueStudents } : FAILED,
    debt: debts ? { status: "ready", lines: debtLines, soms: soms(debtLines.map((line) => ({ currency: line.currency, minor: line.debtMinor })), rates) } : FAILED,
    talk: schedule ? {
      status: "ready", total: schedule.talkCount, soonDays: schedule.soonDays, nextDueOn: schedule.nextDueOn, undated,
      rows: schedule.talk.map((item) => ({
        id: `${item.caseId}:${item.currency}:${item.dueOn}`, caseId: item.caseId, student: item.studentName?.trim() || "Имя не указано",
        curator: item.curator, amount: { currency: som(item.currency), minor: item.amountMinor }, dueOn: item.dueOn,
        days: dayNumber(item.dueOn) - dayNumber(schedule.today),
      })),
    } : FAILED,
    directions,
    directionsPartial: Object.values(columns).some((source) => source === null),
    rateLine,
  };
}
