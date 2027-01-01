"use server";

import { revalidatePath } from "next/cache";

import { EXPENSE_CURRENCIES, isExpenseId, parseExpenseFilters } from "../finance-expenses-contract";
import { expensesCsv, expensesXlsx } from "../finance-expenses-export";
import { isRealIsoDate } from "../marketing-contract";
import { parseSpendAmount } from "../marketing-view";
import { staffCanExpensesTab } from "../platform-access";
import { requirePlatformStaffActor } from "../platform-guards";
import { dayInOrganizationTimezone } from "../platform-task-deadline";
import { runExpenseCommand, type ExpenseCommandStatus } from "./finance-expenses-commands";
import { readExpensesJournal } from "./finance-expenses-source";

const CONTROL = /[\u0000-\u001f\u007f]/u;
/** Больше этого в один файл не берём: тогда просим сузить период. */
const EXPORT_LIMIT = 5000;
const LIMITS = { counterparty: 200, description: 500, direction: 100, campaign: 100 } as const;
export type ExpenseAnswer = Readonly<{ status: ExpenseCommandStatus }>;

export type ExpenseFormInput = Readonly<{
  requestId: string; categoryId: string; paidOn: string; amount: string; currency: string; periodStart: string; periodEnd: string;
  counterparty: string; description: string; direction: string; campaign: string;
}>;

async function command(name: string, args: Record<string, unknown>): Promise<ExpenseAnswer> {
  const actor = await requirePlatformStaffActor();
  if (!staffCanExpensesTab(actor)) return { status: "denied" };
  const status = await runExpenseCommand(actor, name, args);
  if (status === "saved") { revalidatePath("/finance"); revalidatePath("/marketing"); }
  return { status };
}

export async function addExpenseAction(input: ExpenseFormInput): Promise<ExpenseAnswer> {
  const amount = parseSpendAmount(input.amount);
  const text = (key: keyof typeof LIMITS) => input[key].trim() || null;
  const period = input.periodStart || input.periodEnd;
  if (!isExpenseId(input.requestId) || !isExpenseId(input.categoryId) || !isRealIsoDate(input.paidOn) || amount === null
    || !(EXPENSE_CURRENCIES as readonly string[]).includes(input.currency)
    || (period && (!isRealIsoDate(input.periodStart) || !isRealIsoDate(input.periodEnd) || input.periodStart > input.periodEnd))
    || (Object.keys(LIMITS) as (keyof typeof LIMITS)[]).some((key) => { const value = text(key); return value !== null && (value.length > LIMITS[key] || CONTROL.test(value)); })) {
    return { status: "invalid" };
  }
  return command("company_expense_add_v1", {
    p_request_id: input.requestId, p_category_id: input.categoryId, p_paid_on: input.paidOn, p_amount_minor: amount,
    p_currency: input.currency, p_period_start: period ? input.periodStart : null, p_period_end: period ? input.periodEnd : null,
    p_counterparty: text("counterparty"), p_description: text("description"), p_direction: text("direction"), p_campaign: text("campaign"),
  });
}

export async function cancelExpenseAction(requestId: string, expenseId: string, reason: string): Promise<ExpenseAnswer> {
  const why = reason.trim();
  if (!isExpenseId(requestId) || !isExpenseId(expenseId) || !why || why.length > 500 || CONTROL.test(why)) return { status: "invalid" };
  return command("company_expense_cancel_v1", { p_request_id: requestId, p_expense_id: expenseId, p_reason: why });
}

export async function addExpenseCategoryAction(label: string): Promise<ExpenseAnswer> {
  const value = label.trim();
  if (!value || value.length > 80 || CONTROL.test(value)) return { status: "invalid" };
  return command("company_expense_category_add_v1", { p_label: value });
}

export async function archiveExpenseCategoryAction(categoryId: string, archived: boolean): Promise<ExpenseAnswer> {
  if (!isExpenseId(categoryId) || typeof archived !== "boolean") return { status: "invalid" };
  return command("company_expense_category_archive_v1", { p_category_id: categoryId, p_archived: archived });
}

export type ExpenseExportAnswer =
  | Readonly<{ status: "file"; filename: string; base64: string; mime: string }>
  | Readonly<{ status: "empty" | "too_large" | "denied" | "unavailable" }>;

const FILE = {
  csv: { mime: "text/csv;charset=utf-8", build: expensesCsv },
  xlsx: { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", build: expensesXlsx },
} as const;

/** Файл тех же записей, что на экране: период и фильтры приходят из адреса страницы и разбираются заново. */
export async function exportExpensesAction(query: Record<string, string>, format: keyof typeof FILE): Promise<ExpenseExportAnswer> {
  const actor = await requirePlatformStaffActor();
  if (!Object.hasOwn(FILE, format)) return { status: "unavailable" };
  const filters = parseExpenseFilters(query, dayInOrganizationTimezone(new Date()));
  const read = await readExpensesJournal(actor, filters, EXPORT_LIMIT);
  if (read.status !== "ok") return { status: read.status };
  if (read.journal.entriesMatched > read.journal.entries.length) return { status: "too_large" };
  if (!read.journal.entries.some((entry) => !entry.cancelledAt)) return { status: "empty" };
  const { mime, build } = FILE[format];
  return {
    status: "file", mime, filename: `EVO-expenses-${filters.from}-${filters.to}.${format}`,
    base64: Buffer.from(build(read.journal)).toString("base64"),
  };
}
