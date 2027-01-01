import { decimal, toMinor } from "./lead-sale-conditions-form-values.ts";
import { moneyInputProblem } from "./money-input.ts";
import { parseSalesUuid } from "./platform-sales-register-contract.ts";

/**
 * Стоимость договора в окне «Данные студента» и «Удалить» остатка платежа (миграция 504, решение владельца 29.12.2026).
 * Чистые правила: что прочитано, что отправить и что сказать. Права и проверки — в базе.
 */

export const CASE_COST_CURRENCIES = ["USD", "EUR", "KGS"] as const;
export type CaseCostCurrency = (typeof CASE_COST_CURRENCIES)[number];

export type CaseServiceCost = Readonly<{
  studentCaseId: string;
  /** У дела есть лид, в «Условиях продажи» которого хранится стоимость. */
  available: boolean;
  costMinor: string | null;
  /**
   * Код валюты как записан. Продажа записывает и рубли (499), а это окно сохраняет только `CASE_COST_CURRENCIES`:
   * чужую валюту оно показывает и не трогает, а не подменяет своей.
   */
  currency: string | null;
  revision: string;
  /** Оплачено за вычетом возвратов по валютам (копейки). */
  paid: Readonly<Partial<Record<string, string>>>;
}>;

export type CaseCostReadResult =
  | Readonly<{ status: "ready"; cost: CaseServiceCost }>
  | Readonly<{ status: "forbidden" | "unavailable" }>;

export type CaseCostSaveStatus =
  | "saved" | "forbidden" | "invalid" | "stale" | "below_paid" | "currency_locked" | "unavailable";

const isCurrency = (value: unknown): value is CaseCostCurrency =>
  typeof value === "string" && (CASE_COST_CURRENCIES as readonly string[]).includes(value);
const isCode = (value: unknown): value is string => typeof value === "string" && /^[A-Z]{3}$/.test(value);
const isMinor = (value: unknown): value is string => typeof value === "string" && /^\d{1,13}$/.test(value);

/** Лишние ключи не мешают; неверные значения — ошибка. */
export function parseCaseServiceCost(data: unknown, organizationId: string, studentCaseId: string): CaseServiceCost {
  const row = data as Record<string, unknown> | null;
  if (!row || typeof row !== "object" || row.organization_id !== organizationId
    || parseSalesUuid(row.student_case_id) !== studentCaseId || typeof row.available !== "boolean"
    || (row.cost_minor !== null && !isMinor(row.cost_minor))
    || !(typeof row.revision === "string" && /^\d{1,18}$/.test(row.revision))
    || !row.paid || typeof row.paid !== "object") {
    throw new Error("case_service_cost_invalid_payload");
  }
  const paid: Partial<Record<string, string>> = {};
  for (const [currency, minor] of Object.entries(row.paid as Record<string, unknown>)) {
    if (isCode(currency) && isMinor(minor) && BigInt(minor) > BigInt(0)) paid[currency] = minor;
  }
  return {
    studentCaseId,
    available: row.available,
    costMinor: row.cost_minor as string | null,
    currency: isCode(row.currency) ? row.currency : null,
    revision: row.revision,
    paid,
  };
}

/** Какие валюты показать в списке: после оплаты — только ту, что уже есть. */
export function caseCostCurrencyChoices(cost: CaseServiceCost): readonly string[] {
  // Записанная и оплаченная валюты остаются в списке, даже если здесь их не сохранить: иначе поле молча выберет USD.
  const known = [...new Set<string>([...CASE_COST_CURRENCIES, ...Object.keys(cost.paid), ...(cost.currency ? [cost.currency] : [])])];
  const paidIn = known.filter((currency) => cost.paid[currency] !== undefined);
  if (paidIn.length === 0) return known;
  return cost.currency ? [cost.currency] : paidIn;
}

export function caseCostFieldValues(cost: CaseServiceCost): Readonly<{ amount: string; currency: string }> {
  return {
    amount: cost.costMinor === null ? "" : decimal(cost.costMinor).replace(/\.00$/, ""),
    currency: cost.currency ?? caseCostCurrencyChoices(cost)[0]!,
  };
}

export type CaseCostChange =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "invalid"; reason: "amount" | "too_large" | "empty" | "below_paid" | "currency" }>
  | Readonly<{ kind: "save"; costMinor: string; currency: CaseCostCurrency }>;

/** Что из набранного отправлять. Пустое поле у дела без стоимости — не правка; стереть указанную стоимость нельзя. */
export function caseCostChange(cost: CaseServiceCost, amount: string, currency: string): CaseCostChange {
  const minor = toMinor(amount);
  if (minor === "") return cost.costMinor === null ? { kind: "none" } : { kind: "invalid", reason: "empty" };
  // Число, только не помещается в суммы CRM (база такую стоимость тоже не примет) — это не «не число».
  const problem = moneyInputProblem(amount);
  if (problem === "tooLarge") return { kind: "invalid", reason: "too_large" };
  // Как в самом поле: число без пробелов (общий разбор сумм пробелы прощает, здесь подсказка их не разрешает).
  if (problem === "format" || minor === "invalid") return { kind: "invalid", reason: "amount" };
  if (minor === cost.costMinor && currency === cost.currency) return { kind: "none" };
  // Это уже правка. Сохраняются только свои валюты: сумму в чужой (рубли) здесь не меняют.
  if (!isCurrency(currency)) return { kind: "invalid", reason: "currency" };
  const paid = cost.paid[currency];
  if (paid !== undefined && BigInt(minor) < BigInt(paid)) return { kind: "invalid", reason: "below_paid" };
  return { kind: "save", costMinor: minor, currency };
}

/** Отказ базы → состояние. */
export function caseCostErrorStatus(error: Readonly<{ code?: string; message?: string }>): CaseCostSaveStatus {
  if (error.code === "42501") return "forbidden";
  const message = error.message ?? "";
  if (error.code === "PT409" || message.includes("case_service_cost_stale")) return "stale";
  if (message.includes("case_service_cost_below_paid")) return "below_paid";
  if (message.includes("case_service_cost_currency_locked")) return "currency_locked";
  return error.code === "22023" || error.code === "23505" ? "invalid" : "unavailable";
}
