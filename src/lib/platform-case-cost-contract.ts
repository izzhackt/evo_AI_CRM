import { decimal, toMinor } from "./lead-sale-conditions-form-values.ts";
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
  currency: CaseCostCurrency | null;
  revision: string;
  /** Оплачено за вычетом возвратов по валютам (копейки). */
  paid: Readonly<Partial<Record<CaseCostCurrency, string>>>;
}>;

export type CaseCostReadResult =
  | Readonly<{ status: "ready"; cost: CaseServiceCost }>
  | Readonly<{ status: "forbidden" | "unavailable" }>;

export type CaseCostSaveStatus =
  | "saved" | "forbidden" | "invalid" | "stale" | "below_paid" | "currency_locked" | "unavailable";

export type CaseRemainderStatus = "idle" | "saved" | "forbidden" | "stale" | "nothing" | "no_paid" | "unavailable";
export type CaseRemainderState = Readonly<{ status: CaseRemainderStatus; requestId: string }>;

const isCurrency = (value: unknown): value is CaseCostCurrency =>
  typeof value === "string" && (CASE_COST_CURRENCIES as readonly string[]).includes(value);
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
  const paid: Partial<Record<CaseCostCurrency, string>> = {};
  for (const [currency, minor] of Object.entries(row.paid as Record<string, unknown>)) {
    if (isCurrency(currency) && isMinor(minor) && BigInt(minor) > BigInt(0)) paid[currency] = minor;
  }
  return {
    studentCaseId,
    available: row.available,
    costMinor: row.cost_minor as string | null,
    currency: isCurrency(row.currency) ? row.currency : null,
    revision: row.revision,
    paid,
  };
}

/** Какие валюты можно выбрать: после оплаты — только ту, что уже есть. */
export function caseCostCurrencyChoices(cost: CaseServiceCost): readonly CaseCostCurrency[] {
  const paidIn = CASE_COST_CURRENCIES.filter((currency) => cost.paid[currency] !== undefined);
  if (paidIn.length === 0) return CASE_COST_CURRENCIES;
  return cost.currency ? [cost.currency] : paidIn;
}

export function caseCostFieldValues(cost: CaseServiceCost): Readonly<{ amount: string; currency: CaseCostCurrency }> {
  return {
    amount: cost.costMinor === null ? "" : decimal(cost.costMinor).replace(/\.00$/, ""),
    currency: cost.currency ?? caseCostCurrencyChoices(cost)[0]!,
  };
}

export type CaseCostChange =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "invalid"; reason: "amount" | "empty" | "below_paid" }>
  | Readonly<{ kind: "save"; costMinor: string; currency: CaseCostCurrency }>;

/** Что из набранного отправлять. Пустое поле у дела без стоимости — не правка; стереть указанную стоимость нельзя. */
export function caseCostChange(cost: CaseServiceCost, amount: string, currency: string): CaseCostChange {
  const minor = toMinor(amount);
  if (minor === "") return cost.costMinor === null ? { kind: "none" } : { kind: "invalid", reason: "empty" };
  if (minor === "invalid" || !isCurrency(currency)) return { kind: "invalid", reason: "amount" };
  if (minor === cost.costMinor && currency === cost.currency) return { kind: "none" };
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

export function caseRemainderErrorStatus(error: Readonly<{ code?: string; message?: string }>): CaseRemainderStatus {
  if (error.code === "42501") return "forbidden";
  const message = error.message ?? "";
  if (error.code === "PT409" || message.includes("case_agreement_stale")) return "stale";
  if (message.includes("case_agreement_nothing_outstanding")) return "nothing";
  if (message.includes("case_agreement_no_net_paid")) return "no_paid";
  return "unavailable";
}
