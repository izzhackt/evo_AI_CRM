import "server-only";
import type { PlatformActor } from "../platform-auth";
import {
  caseRemovalError,
  parseCasePaymentRemovals,
  type CasePaymentRemovals,
  type CaseRemovalOutcome,
  type CaseRowKind,
} from "../platform-case-removal-contract";
import { parseSalesUuid } from "../platform-sales-register-contract";
import { createSupabaseServerClient } from "../supabase/server";

/**
 * platform.staff_case_payment_removals_v1 (505). null — читать нечего или нельзя (нет права, миграции ещё нет, сбой):
 * карточка «Оплата» открывается без «Удалённых».
 */
export async function readCasePaymentRemovals(actor: PlatformActor, studentCaseId: string): Promise<CasePaymentRemovals | null> {
  const normalizedCaseId = parseSalesUuid(studentCaseId);
  if (!normalizedCaseId) return null;
  try {
    const client = await createSupabaseServerClient();
    const { data, error } = await client.schema("platform").rpc("staff_case_payment_removals_v1", { p_student_case_id: normalizedCaseId });
    return error ? null : parseCasePaymentRemovals(data, actor.organizationId, normalizedCaseId);
  } catch {
    return null;
  }
}

/** Обе команды отвечают строкой {removal_id, row_kind, row_id, amount_minor}; чужой или неполный ответ — не успех. */
async function command(
  name: "delete_case_payment_row_v1" | "restore_case_payment_row_v1",
  args: Record<string, unknown>,
  confirms: (row: Record<string, unknown>) => boolean,
): Promise<CaseRemovalOutcome> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc(name, args);
  if (error) return caseRemovalError(error);
  return data && typeof data === "object" && parseSalesUuid((data as Record<string, unknown>).removal_id) && confirms(data as Record<string, unknown>)
    ? { status: "saved" } : { status: "unavailable" };
}

export function deleteCasePaymentRow(actor: PlatformActor, requestId: string, args: Readonly<{
  p_student_case_id: string; p_row_kind: CaseRowKind; p_row_id: string; p_expected_amount_minor: string;
}>): Promise<CaseRemovalOutcome> {
  return command("delete_case_payment_row_v1", { ...args, p_organization_id: actor.organizationId, p_request_id: requestId },
    (row) => row.row_kind === args.p_row_kind && row.row_id === args.p_row_id && String(row.amount_minor) === args.p_expected_amount_minor);
}

export function restoreCasePaymentRow(actor: PlatformActor, requestId: string, args: Readonly<{
  p_student_case_id: string; p_removal_id: string;
}>): Promise<CaseRemovalOutcome> {
  return command("restore_case_payment_row_v1", { ...args, p_organization_id: actor.organizationId, p_request_id: requestId },
    (row) => row.removal_id === args.p_removal_id);
}
