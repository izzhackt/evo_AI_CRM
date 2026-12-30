import { financeMoney } from "./platform-finance-entry-contract.ts";

/**
 * Сумма и название у денежного события «История» дела (`payment_detail`): у записанного платежа (376) и у «Удалить» и
 * «Вернуть» строки «Оплаты» (505). Сумма — в минимальных единицах, как во всех чтениях денег; название — обязательства
 * («Второй платёж»), `null`, если его нет или оно не прошло проверку текста.
 */
export type CasePaymentDetail = Readonly<{
  amountMinor: string;
  currency: string;
  kind: "payment" | "refund" | "unpaid_plan" | "remainder";
  label: string | null;
}>;

const KINDS = ["payment", "refund", "unpaid_plan", "remainder"] as const;
/** Что сделано со строкой (505): «Удалена оплата», «Возвращён остаток». */
const ROW_WORDS: Readonly<Record<string, Readonly<Record<CasePaymentDetail["kind"], string>>>> = {
  "case.payment.row.delete": { payment: "Удалена оплата", refund: "Удалён возврат", unpaid_plan: "Удалён платёж из графика", remainder: "Удалён остаток" },
  "case.payment.row.restore": { payment: "Возвращена оплата", refund: "Возвращена запись о возврате", unpaid_plan: "Возвращён платёж в график", remainder: "Возвращён остаток" },
};

/** Действия, строка которых в «Истории» несёт `payment_detail`. */
export function isCasePaymentAction(action: string): boolean {
  return action === "finance.payment.record" || Object.hasOwn(ROW_WORDS, action);
}

/** Разбор поля `payment_detail`; что-то не так — `null` (строка остаётся «Платёж записан»). */
export function parseCasePaymentDetail(value: unknown): CasePaymentDetail | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const amount = row.amount_minor;
  if (!(typeof amount === "number" && Number.isSafeInteger(amount) && amount >= 0) && !(typeof amount === "string" && /^\d{1,18}$/u.test(amount))) return null;
  if (typeof row.currency !== "string" || !/^[A-Z]{3}$/u.test(row.currency)) return null;
  const kind = KINDS.find((known) => known === row.kind);
  if (!kind) return null;
  const label = typeof row.label === "string" && row.label.trim() !== "" && row.label.length <= 500 ? row.label.trim() : null;
  return Object.freeze({ amountMinor: String(amount), currency: row.currency, kind, label });
}

/** «Записана оплата 500 USD · Второй платёж», «Записан возврат 120,50 USD», «Удалён остаток 300 EUR · Транш 1». */
export function casePaymentLine(detail: CasePaymentDetail, action = "finance.payment.record"): string {
  const amount = financeMoney(detail.amountMinor, detail.currency).replace(/,00(?= [A-Z]{3}$)/u, "");
  const what = ROW_WORDS[action]?.[detail.kind] ?? (detail.kind === "refund" ? "Записан возврат" : "Записана оплата");
  return `${what} ${amount}${detail.label ? ` · ${detail.label}` : ""}`;
}
