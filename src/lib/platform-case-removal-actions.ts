"use server";
import { revalidatePath } from "next/cache";
import { requirePlatformStaffActor } from "./platform-guards";
import { isStaffPreview } from "./platform-access.ts";
import { isCaseRowKind, type CaseRemovalOutcome, type CaseRemovalState } from "./platform-case-removal-contract";
import { parseSalesUuid } from "./platform-sales-register-contract";
import { exactActionStringFields } from "./server/action-form-fields";
import { deleteCasePaymentRow, restoreCasePaymentRow } from "./v3/case-removals-source";

async function settle(requestId: string, run: () => Promise<CaseRemovalOutcome>): Promise<CaseRemovalState> {
  try {
    const outcome = await run();
    if (outcome.status === "saved") {
      revalidatePath("/profile");
      revalidatePath("/main");
    }
    return { ...outcome, requestId };
  } catch {
    return { status: "unavailable", requestId };
  }
}

/** «Удалить» любой строки «Оплаты»: платёж графика, остаток или оплата. Всё возвращается из «Удалённых». */
export async function deleteCasePaymentRowAction(previous: CaseRemovalState, form: FormData): Promise<CaseRemovalState> {
  const actor = await requirePlatformStaffActor();
  const fields = exactActionStringFields(form, ["request_id", "student_case_id", "row_kind", "row_id", "expected_amount_minor"]);
  const requestId = fields && parseSalesUuid(fields.get("request_id"));
  const studentCaseId = fields && parseSalesUuid(fields.get("student_case_id"));
  const rowId = fields && parseSalesUuid(fields.get("row_id"));
  const kind = fields?.get("row_kind");
  const amount = fields?.get("expected_amount_minor") ?? "";
  if (!requestId || !studentCaseId || !rowId || !isCaseRowKind(kind) || !/^[1-9]\d{0,17}$/.test(amount)) {
    return { status: "invalid", requestId: requestId ?? previous.requestId };
  }
  if (isStaffPreview(actor)) return { status: "forbidden", requestId };
  return settle(requestId, () => deleteCasePaymentRow(actor, requestId, {
    p_student_case_id: studentCaseId, p_row_kind: kind, p_row_id: rowId, p_expected_amount_minor: amount,
  }));
}

export async function restoreCasePaymentRowAction(previous: CaseRemovalState, form: FormData): Promise<CaseRemovalState> {
  const actor = await requirePlatformStaffActor();
  const fields = exactActionStringFields(form, ["request_id", "student_case_id", "removal_id"]);
  const requestId = fields && parseSalesUuid(fields.get("request_id"));
  const studentCaseId = fields && parseSalesUuid(fields.get("student_case_id"));
  const removalId = fields && parseSalesUuid(fields.get("removal_id"));
  if (!requestId || !studentCaseId || !removalId) return { status: "invalid", requestId: requestId ?? previous.requestId };
  if (isStaffPreview(actor)) return { status: "forbidden", requestId };
  return settle(requestId, () => restoreCasePaymentRow(actor, requestId, { p_student_case_id: studentCaseId, p_removal_id: removalId }));
}
