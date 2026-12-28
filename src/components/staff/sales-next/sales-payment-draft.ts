import type { SalesRegisterRow } from "@/lib/platform-sales-register-contract";

/** Суммы в форме продажи — текстом, как набрали; серверу — в минорных единицах. */
export const decimal = (value: number | null): string => (value === null ? "" : `${Math.floor(value / 100)}.${String(value % 100).padStart(2, "0")}`);
export function minor(value: string): string {
  if (value.trim() === "") return "";
  const normalized = value.trim().replace(",", ".");
  if (!/^\d{1,11}(\.\d{1,2})?$/.test(normalized)) return "invalid";
  const [whole, cents = ""] = normalized.split(".");
  return String(BigInt(whole) * BigInt(100) + BigInt(cents.padEnd(2, "0")));
}

/** Доплата в форме; `id` постоянный, поэтому правка не пересоздаёт доплату и её чек остаётся при ней. */
export type ExtraDraft = Readonly<{ id: string; paid_on: string; amount: string; currency: string; note: string }>;

export const extraDrafts = (json: string): ExtraDraft[] => JSON.parse(json) as ExtraDraft[];
export const extraDraftsOf = (row: SalesRegisterRow | null): string => JSON.stringify((row?.extraPayments ?? []).map((item): ExtraDraft => ({
  id: item.id, paid_on: item.paidOn ?? "", amount: decimal(item.amountMinor), currency: item.currency ?? "", note: item.note })));

/** Для команды: без суммы нет валюты; совсем пустая строка формы не отправляется. */
export const extraPaymentsWire = (json: string): string => JSON.stringify(extraDrafts(json)
  .filter((item) => item.paid_on || item.amount.trim() || item.note.trim())
  .map((item) => ({ id: item.id, paid_on: item.paid_on, amount_minor: minor(item.amount), currency: item.amount.trim() ? item.currency : "",
    note: item.note.trim() })));

export const salesReceiptFileHref = (recordId: string, receiptId: string): string => `/api/v3/sales-register-receipts/${recordId}/${receiptId}/download`;
/** Адрес загрузки: без доплаты — чек первой оплаты. */
export const salesReceiptPath = (recordId: string, paymentId: string | null): string =>
  `/api/v3/sales-register-receipts/${recordId}${paymentId ? `?payment=${paymentId}` : ""}`;

/** «05.12.2026» или «без даты», «100.00 USD», заметка — одной строкой. */
export const paymentText = (date: string | null, amount: string, currency: string, note = ""): string => [
  date ? date.split("-").reverse().join(".") : "без даты", amount ? `${amount} ${currency}`.trim() : "", note].filter(Boolean).join(" · ");

/** Список доплат строкой — для «что изменил другой сотрудник». */
export const extraPaymentsText = (json: string): string =>
  extraDrafts(json).map((item) => paymentText(item.paid_on || null, item.amount, item.currency, item.note)).join("; ");
