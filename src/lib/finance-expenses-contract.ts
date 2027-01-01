/**
 * «Расходы» («Финансы → Расходы»): разбор ответа `company_expenses_journal_v1` и значения формы. Чтение терпимое (лишние
 * ключи пропускаются), строки с кривыми значениями делают ответ негодным: «не загрузилось» честнее неполного журнала.
 */
import { isRealIsoDate } from "./marketing-contract.ts";

/** Валюты формы: курс EVO есть у USD, EUR, RUB, KZT, CNY (сомы — сами); по MYR сумма в сомах будет пустой. */
export const EXPENSE_CURRENCIES = ["KGS", "USD", "EUR", "CNY", "MYR", "RUB", "KZT"] as const;
export const EXPENSE_SOURCE_NOTE = { manual: "", marketing: "из «Маркетинга»", import: "из файла" } as const;

export type ExpenseCategory = Readonly<{ id: string; code: string; label: string; archived: boolean }>;
export type ExpenseEntry = Readonly<{
  id: string; categoryId: string; paidOn: string; periodStart: string; periodEnd: string;
  amountMinor: number; currency: string; amountKgsMinor: number | null;
  /** Часть расхода, попавшая в выбранный период (по дням), в валюте и в сомах. */
  shareMinor: number; shareKgsMinor: number | null;
  counterparty: string | null; description: string | null; direction: string | null; campaign: string | null;
  source: keyof typeof EXPENSE_SOURCE_NOTE; createdByName: string | null;
  cancelledAt: string | null; cancelledByName: string | null; cancelReason: string | null;
}>;
export type ExpenseTotal = Readonly<{ currency: string; amountMinor: number; entries: number }>;
export type ExpenseCategoryTotal = ExpenseTotal & Readonly<{ categoryId: string; code: string; label: string }>;
export type ExpensesJournal = Readonly<{
  from: string; to: string; canManage: boolean; canEditCategories: boolean;
  categories: readonly ExpenseCategory[];
  byCategory: readonly ExpenseCategoryTotal[]; totals: readonly ExpenseTotal[];
  totalKgsMinor: number; currenciesWithoutRate: readonly string[]; entriesCounted: number;
  entries: readonly ExpenseEntry[]; entriesMatched: number;
}>;
export type ExpensesJournalRead =
  | Readonly<{ status: "ok"; journal: ExpensesJournal }>
  | Readonly<{ status: "denied" }>
  | Readonly<{ status: "unavailable" }>;

export type ExpenseFilters = Readonly<{
  from: string; to: string; category: string | null; currency: string | null; query: string | null;
  /** В адресе был период, который нельзя показать: вместо него этот месяц, и экран это говорит. */
  periodReset?: boolean;
}>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
export const isExpenseId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
/** День, который принимает база: с 2000 по 2100 год. */
export const isExpenseDay = (value: unknown): value is string => isRealIsoDate(value) && value >= "2000-01-01" && value <= "2100-12-31";

const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
/** Целый календарный месяц: `offset` 0 — этот, -1 — прошлый. `today` — «ГГГГ-ММ-ДД» по Бишкеку. */
export function expenseMonth(today: string, offset: number): Readonly<{ from: string; to: string }> {
  const total = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1 + offset;
  const year = Math.floor(total / 12), month = (total % 12) + 1;
  return { from: `${year}-${String(month).padStart(2, "0")}-01`, to: lastDay(year, month) };
}

/** Тот же день через `months` месяцев; последний день месяца остаётся последним. */
export function shiftExpenseDay(day: string, months: number): string {
  const year = Number(day.slice(0, 4)), month = Number(day.slice(5, 7)), date = Number(day.slice(8, 10));
  const target = year * 12 + month - 1 + months, toYear = Math.floor(target / 12), toMonth = (target % 12) + 1;
  const last = Number(lastDay(toYear, toMonth).slice(8));
  const toDate = date === Number(lastDay(year, month).slice(8)) ? last : Math.min(date, last);
  return `${toYear}-${String(toMonth).padStart(2, "0")}-${String(toDate).padStart(2, "0")}`;
}

const DAY = 86_400_000;
const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** Следующий такой же период сразу после этого: целые месяцы — на столько же месяцев, иначе на столько же дней. */
export function nextExpensePeriod(start: string, end: string): Readonly<{ start: string; end: string }> {
  const after = addDays(end, 1);
  for (let months = 1; months <= 12; months += 1) {
    if (shiftExpenseDay(start, months) === after) return { start: after, end: addDays(shiftExpenseDay(after, months), -1) };
  }
  return { start: after, end: addDays(after, (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY) };
}

/** Фильтры из адреса: чего нет или чего не понять — значение по умолчанию (этот месяц, всё). */
export function parseExpenseFilters(raw: Readonly<Record<string, unknown>>, today: string): ExpenseFilters {
  // Повторённый параметр приходит списком: берём первый.
  const param = (key: string) => {
    const value = Array.isArray(raw[key]) ? (raw[key] as unknown[])[0] : raw[key];
    return typeof value === "string" ? value : "";
  };
  const month = expenseMonth(today, 0);
  const from = isExpenseDay(param("from")) ? param("from") : month.from;
  const to = isExpenseDay(param("to")) ? param("to") : month.to;
  const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  const text = param("q").trim();
  const bad = span < 0 || span > 366 || (param("from") !== "" && !isExpenseDay(param("from"))) || (param("to") !== "" && !isExpenseDay(param("to")));
  return {
    ...(bad ? month : { from, to }),
    category: isExpenseId(param("category")) ? param("category") : null,
    currency: (EXPENSE_CURRENCIES as readonly string[]).includes(param("currency")) ? param("currency") : null,
    query: text && text.length <= 200 ? text : null,
    ...(bad ? { periodReset: true } : {}),
  };
}

/** Записанный расход, которого не видно в текущем периоде и фильтрах, и адрес, где он виден; иначе `null`. */
export function hiddenExpenseHref(filters: ExpenseFilters, saved: Readonly<{
  paidOn: string; periodStart: string; periodEnd: string; categoryId: string; currency: string; counterparty: string;
}>): string | null {
  const start = saved.periodStart || saved.paidOn, end = saved.periodEnd || saved.paidOn;
  const seen = start <= filters.to && end >= filters.from
    && (!filters.category || filters.category === saved.categoryId)
    && (!filters.currency || filters.currency === saved.currency)
    && (!filters.query || saved.counterparty.toLowerCase().includes(filters.query.toLowerCase()));
  if (seen) return null;
  const month = (day: string) => expenseMonth(day, 0);
  const to = month(end).to, from = month(start).from;
  // Больше года в один период не показываем: тогда месяц начала.
  const shown = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) <= 366 * 86_400_000 ? to : month(start).to;
  return `/finance?tab=expenses&from=${from}&to=${shown}`;
}

function invalid(): never { throw new Error("company_expenses_invalid_contract"); }
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : invalid();
// Обычная функция: стрелку с <T> тестовый загрузчик читает как JSX.
function list<T>(value: unknown, item: (row: Record<string, unknown>) => T): T[] {
  return Array.isArray(value) ? value.map((row) => item(record(row))) : invalid();
}
const text = (value: unknown): string => typeof value === "string" ? value : invalid();
const optional = (value: unknown): string | null => value === null || value === undefined ? null : text(value);
const date = (value: unknown): string => isRealIsoDate(value) ? value : invalid();
const flag = (value: unknown): boolean => typeof value === "boolean" ? value : invalid();
const count = (value: unknown): number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : invalid();
/** Сумма строкой из базы (`bigint::text`). */
const minor = (value: unknown): number => {
  const result = typeof value === "string" && /^\d{1,18}$/u.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(result) ? result : invalid();
};
const currency = (value: unknown): string => typeof value === "string" && /^[A-Z]{3}$/u.test(value) ? value : invalid();
const total = (row: Record<string, unknown>): ExpenseTotal =>
  ({ currency: currency(row.currency), amountMinor: minor(row.amount_minor), entries: count(row.entries) });

export function parseExpensesJournal(value: unknown, organizationId: string): ExpensesJournal {
  const root = record(value), summary = record(root.summary);
  if (root.organization_id !== organizationId) invalid();
  return {
    from: date(root.from), to: date(root.to), canManage: flag(root.can_manage), canEditCategories: flag(root.can_edit_categories),
    categories: list(root.categories, (row) => ({ id: text(row.id), code: text(row.code), label: text(row.label), archived: flag(row.archived) })),
    byCategory: list(summary.by_category, (row) => ({ ...total(row), categoryId: text(row.category_id), code: text(row.code), label: text(row.label) })),
    totals: list(summary.totals, total),
    totalKgsMinor: minor(summary.total_kgs_minor),
    currenciesWithoutRate: Array.isArray(summary.currencies_without_rate) ? summary.currencies_without_rate.map(currency) : invalid(),
    entriesCounted: count(summary.entries),
    entries: list(root.entries, (row) => {
      const source = text(row.source);
      return {
        id: text(row.id), categoryId: text(row.category_id), paidOn: date(row.paid_on),
        periodStart: date(row.period_start), periodEnd: date(row.period_end),
        amountMinor: minor(row.amount_minor), currency: currency(row.currency),
        amountKgsMinor: row.amount_kgs_minor === null ? null : minor(row.amount_kgs_minor), shareMinor: minor(row.share_minor),
        shareKgsMinor: row.share_kgs_minor === null ? null : minor(row.share_kgs_minor),
        counterparty: optional(row.counterparty), description: optional(row.description), direction: optional(row.direction),
        campaign: optional(row.campaign), source: source in EXPENSE_SOURCE_NOTE ? source as ExpenseEntry["source"] : "manual",
        createdByName: optional(row.created_by_name), cancelledAt: optional(row.cancelled_at),
        cancelledByName: optional(row.cancelled_by_name), cancelReason: optional(row.cancel_reason),
      };
    }),
    entriesMatched: count(root.entries_matched),
  };
}
