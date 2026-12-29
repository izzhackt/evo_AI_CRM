import { parseSalesDate, parseSalesUuid } from "./platform-sales-register-contract.ts";

/**
 * «Удалить» строки «Оплаты» и «Вернуть» из «Удалённых» (решение владельца 29.12.2026, миграция 505).
 * Чтение терпимое (лишние ключи и незнакомый вид строки пропускаются), запись строгая. Права и проверки — в базе.
 */

export const CASE_ROW_KINDS = ["unpaid_plan", "remainder", "payment"] as const;
export type CaseRowKind = (typeof CASE_ROW_KINDS)[number];

export type CasePaymentRemoval = Readonly<{
  id: string;
  kind: CaseRowKind;
  /** Убранная запись — возврат денег (`event_type` у вида «payment»); без поля считается оплатой. */
  refund: boolean;
  label: string;
  amountMinor: string;
  currency: string;
  dateOn: string | null;
  deletedAt: string;
  deletedBy: string | null;
  receiptCount: number;
  canRestore: boolean;
  blockedReason: string | null;
}>;

export type CasePaymentRemovals = Readonly<{ canWrite: boolean; removals: readonly CasePaymentRemoval[] }>;

export type CaseRemovalStatus = "idle" | "saved" | "forbidden" | "changed" | "blocked" | "invalid" | "unavailable";
export type CaseRemovalOutcome = Readonly<{
  status: CaseRemovalStatus;
  /** Код причины из базы для «blocked» (DETAIL); на экран идёт только его слова из `wording.ts`. */
  reason?: string;
}>;
export type CaseRemovalState = CaseRemovalOutcome & Readonly<{ requestId: string }>;

export const isCaseRowKind = (value: unknown): value is CaseRowKind =>
  typeof value === "string" && (CASE_ROW_KINDS as readonly string[]).includes(value);

function fail(): never {
  throw new Error("case_payment_removals_invalid_payload");
}
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : fail();
const text = (value: unknown): string => (typeof value === "string" && value.length <= 1000 ? value : fail());
const optionalText = (value: unknown): string | null => (value === null || value === undefined ? null : text(value));
const match = (value: unknown, pattern: RegExp): string => (pattern.test(text(value)) ? (value as string) : fail());

function parseRemoval(row: Record<string, unknown>, kind: CaseRowKind): CasePaymentRemoval {
  const receipts = Number(row.receipt_count);
  const dateOn = optionalText(row.date_on);
  const deletedAt = text(row.deleted_at);
  if (!Number.isInteger(receipts) || receipts < 0 || typeof row.can_restore !== "boolean"
    || !Number.isFinite(Date.parse(deletedAt)) || (dateOn !== null && !parseSalesDate(dateOn))) fail();
  return {
    id: parseSalesUuid(row.removal_id) ?? fail(),
    kind,
    refund: kind === "payment" && row.event_type === "refund",
    label: optionalText(row.label) ?? "",
    amountMinor: match(row.amount_minor, /^\d{1,18}$/),
    currency: match(row.currency, /^[A-Z]{3}$/),
    dateOn,
    deletedAt,
    deletedBy: optionalText(row.deleted_by_display_name),
    receiptCount: receipts,
    canRestore: row.can_restore,
    blockedReason: optionalText(row.blocked_reason),
  };
}

export function parseCasePaymentRemovals(data: unknown, organizationId: string, studentCaseId: string): CasePaymentRemovals {
  const root = record(data);
  if (root.organization_id !== organizationId || root.student_case_id !== studentCaseId
    || typeof root.can_write !== "boolean" || !Array.isArray(root.removals)) fail();
  const removals: CasePaymentRemoval[] = [];
  for (const raw of root.removals as unknown[]) {
    const row = record(raw);
    if (isCaseRowKind(row.row_kind)) removals.push(parseRemoval(row, row.row_kind));
  }
  return { canWrite: root.can_write, removals };
}

/** Отказ базы → состояние. Всё незнакомое (в том числе нет функции) — «результат неизвестен». */
export function caseRemovalError(error: Readonly<{ code?: string; message?: string; details?: string | null }>): CaseRemovalOutcome {
  if (error.code === "42501") return { status: "forbidden" };
  const message = error.message ?? "";
  if (error.code === "PT409" || message.includes("case_payment_row_changed")) return { status: "changed" };
  if (message.includes("case_payment_delete_blocked") || message.includes("case_payment_restore_blocked")) {
    return { status: "blocked", ...(error.details ? { reason: error.details } : {}) };
  }
  return { status: error.code === "22023" ? "invalid" : "unavailable" };
}
