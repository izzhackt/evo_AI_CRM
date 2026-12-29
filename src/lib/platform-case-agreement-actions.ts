"use server";
import { revalidatePath } from "next/cache";
import { requirePlatformStaffActor } from "./platform-guards";
import { isStaffPreview } from "./platform-access.ts";
import { decimalToMinor, financeLocalDate } from "./platform-finance-entry-contract";
import type { CaseAgreementState } from "./platform-case-agreement-contract";
import {
  CASE_COST_CURRENCIES,
  type CaseCostReadResult,
  type CaseCostSaveStatus,
  type CaseRemainderState,
} from "./platform-case-cost-contract";
import { parseSalesDate, parseSalesUuid } from "./platform-sales-register-contract";
import { exactActionStringFields } from "./server/action-form-fields";
import {
  closeCaseTrancheRemainder,
  readCaseServiceCost,
  recordCasePayment,
  saveCaseServiceCost,
  saveCaseTranche,
} from "./v3/case-agreement-source";

// Same useActionState + requestId + frozen-retry pattern
// FinanceEntryForms.tsx/platform-finance-entry-actions.ts already use (pinned
// by tests/sales-finance-entry.test.mjs) — reused here for the new block's
// two write forms, not re-invented.

export async function saveCaseTrancheAction(
  previous: CaseAgreementState,
  form: FormData,
): Promise<CaseAgreementState> {
  const actor = await requirePlatformStaffActor();
  const fields = exactActionStringFields(form, [
    "request_id",
    "student_case_id",
    "payment_obligation_id",
    "amount",
    "currency",
    "due_on",
    "label",
    "archive",
  ]);
  const requestId = fields && parseSalesUuid(fields.get("request_id"));
  const fail = (status: CaseAgreementState["status"]): CaseAgreementState => ({
    status,
    requestId: requestId ?? previous.requestId,
    resourceId: null,
  });
  if (!fields || !requestId) return fail("invalid");
  if (isStaffPreview(actor)) return fail("forbidden");
  const text = (key: string) => fields.get(key)!.trim();
  const studentCaseId = parseSalesUuid(text("student_case_id"));
  const obligationId = text("payment_obligation_id")
    ? parseSalesUuid(text("payment_obligation_id"))
    : null;
  const archive = text("archive") === "true";
  const amountRaw = text("amount");
  const amount = amountRaw ? decimalToMinor(amountRaw) : null;
  const currency = text("currency") ? text("currency").toUpperCase() : null;
  const dueOnRaw = text("due_on");
  const dueOn = dueOnRaw ? parseSalesDate(dueOnRaw) : null;
  const label = text("label");
  if (
    !studentCaseId ||
    (text("payment_obligation_id") && !obligationId) ||
    (amountRaw && !amount) ||
    (currency && !/^[A-Z]{3}$/.test(currency)) ||
    (dueOnRaw && !dueOn) ||
    label.length > 500 ||
    [...fields.values()].some((value) =>
      value.length > 2000 ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
    )
  ) {
    return fail("invalid");
  }
  try {
    const state = await saveCaseTranche(actor, requestId, {
      p_student_case_id: studentCaseId,
      p_payment_obligation_id: obligationId,
      p_amount_minor: amount,
      p_currency: currency,
      p_due_on: dueOn,
      p_label: label || null,
      p_archive: archive,
    });
    if (state.status === "saved") {
      revalidatePath("/profile");
      revalidatePath("/main");
    }
    return state;
  } catch {
    return fail("unavailable");
  }
}

export async function recordCasePaymentAction(
  previous: CaseAgreementState,
  form: FormData,
): Promise<CaseAgreementState> {
  const actor = await requirePlatformStaffActor();
  const fields = exactActionStringFields(form, [
    "request_id",
    "student_case_id",
    "payment_obligation_id",
    "amount",
    "currency",
    "at",
    "note",
  ]);
  const requestId = fields && parseSalesUuid(fields.get("request_id"));
  const fail = (status: CaseAgreementState["status"]): CaseAgreementState => ({
    status,
    requestId: requestId ?? previous.requestId,
    resourceId: null,
  });
  if (!fields || !requestId) return fail("invalid");
  if (isStaffPreview(actor)) return fail("forbidden");
  const text = (key: string) => fields.get(key)!.trim();
  const studentCaseId = parseSalesUuid(text("student_case_id"));
  const obligationId = parseSalesUuid(text("payment_obligation_id"));
  const amount = decimalToMinor(text("amount"));
  const currency = text("currency").toUpperCase();
  // occurred_on is a DATE: preserve the validated Bishkek calendar day.
  const occurredOn = financeLocalDate(text("at"));
  const note = text("note");
  if (
    !studentCaseId || !obligationId || !amount || !occurredOn ||
    !/^[A-Z]{3}$/.test(currency) || note.length > 1000 ||
    [...fields.values()].some((value) =>
      value.length > 2000 ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
    )
  ) {
    return fail("invalid");
  }
  try {
    const state = await recordCasePayment(actor, requestId, {
      p_student_case_id: studentCaseId,
      p_payment_obligation_id: obligationId,
      p_amount_minor: amount,
      p_currency: currency,
      p_occurred_on: occurredOn,
      p_note: note || null,
    });
    if (state.status === "saved") {
      revalidatePath("/profile");
      revalidatePath("/main");
    }
    return state;
  } catch {
    return fail("unavailable");
  }
}

/** Что показать в окне «Данные студента». Отказ базы — поля стоимости нет. */
export async function readCaseServiceCostAction(studentCaseId: string): Promise<CaseCostReadResult> {
  const actor = await requirePlatformStaffActor();
  if (isStaffPreview(actor)) return { status: "forbidden" };
  try {
    return await readCaseServiceCost(actor, studentCaseId);
  } catch {
    return { status: "unavailable" };
  }
}

export async function saveCaseServiceCostAction(form: FormData): Promise<Readonly<{ status: CaseCostSaveStatus }>> {
  const actor = await requirePlatformStaffActor();
  const fields = exactActionStringFields(form, ["request_id", "student_case_id", "expected_revision", "cost_minor", "currency"]);
  const requestId = fields && parseSalesUuid(fields.get("request_id"));
  const studentCaseId = fields && parseSalesUuid(fields.get("student_case_id"));
  if (!fields || !requestId || !studentCaseId) return { status: "invalid" };
  if (isStaffPreview(actor)) return { status: "forbidden" };
  const revision = fields.get("expected_revision")!;
  const cost = fields.get("cost_minor")!;
  const currency = fields.get("currency")!;
  if (!/^\d{1,18}$/.test(revision) || !/^\d{1,13}$/.test(cost) || !(CASE_COST_CURRENCIES as readonly string[]).includes(currency)) {
    return { status: "invalid" };
  }
  try {
    const status = await saveCaseServiceCost(actor, requestId, {
      p_student_case_id: studentCaseId, p_expected_revision: revision, p_cost_minor: cost, p_currency: currency,
    });
    if (status === "saved") {
      revalidatePath("/profile");
      revalidatePath("/main");
    }
    return { status };
  } catch {
    return { status: "unavailable" };
  }
}

/** «Удалить» остаток частично оплаченного платежа: оплата и чек остаются. */
export async function closeCaseTrancheRemainderAction(
  previous: CaseRemainderState,
  form: FormData,
): Promise<CaseRemainderState> {
  const actor = await requirePlatformStaffActor();
  const fields = exactActionStringFields(form, ["request_id", "student_case_id", "payment_obligation_id", "outstanding_minor"]);
  const requestId = fields && parseSalesUuid(fields.get("request_id"));
  const studentCaseId = fields && parseSalesUuid(fields.get("student_case_id"));
  const obligationId = fields && parseSalesUuid(fields.get("payment_obligation_id"));
  const outstanding = fields?.get("outstanding_minor") ?? "";
  if (!requestId || !studentCaseId || !obligationId || !/^[1-9]\d{0,13}$/.test(outstanding)) {
    return { status: "unavailable", requestId: requestId ?? previous.requestId };
  }
  if (isStaffPreview(actor)) return { status: "forbidden", requestId };
  try {
    const status = await closeCaseTrancheRemainder(actor, requestId, {
      p_student_case_id: studentCaseId, p_payment_obligation_id: obligationId, p_expected_outstanding_minor: outstanding,
    });
    if (status === "saved") {
      revalidatePath("/profile");
      revalidatePath("/main");
    }
    return { status, requestId };
  } catch {
    return { status: "unavailable", requestId };
  }
}
