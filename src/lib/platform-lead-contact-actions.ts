"use server";
import { revalidatePath } from "next/cache";
import { parseLeadDirectionEdit, parseLeadPhoneEdit, type LeadContactEditState } from "./lead-contact-contract";
import { requirePlatformStaffActor } from "./platform-guards";
import { parseSalesUuid } from "./platform-sales-register-contract";
import { exactActionStringFields } from "./server/action-form-fields";
import { setLeadDirection, setLeadPhone } from "./v3/lead-contact-source";

/**
 * Правка телефона и направления лида (миграция 437). Форма — ровно перечисленные поля, лишние и повторные
 * отклоняются. Права проверяет база; просмотр роли ничего не пишет (отказ в источнике, до базы).
 */
function invalid(previous: LeadContactEditState, fields: ReadonlyMap<string, string> | null): LeadContactEditState {
  return { status: "invalid", requestId: (fields && parseSalesUuid(fields.get("request_id"))) || previous.requestId, value: null };
}

export async function setLeadPhoneAction(previous: LeadContactEditState, form: FormData): Promise<LeadContactEditState> {
  const actor = await requirePlatformStaffActor();
  const fields = exactActionStringFields(form, ["request_id", "lead_id", "expected_phone", "phone"]);
  const input = fields && parseLeadPhoneEdit(fields);
  if (!input) return invalid(previous, fields);
  const result = await setLeadPhone(actor, input);
  if (result.status === "saved") { revalidatePath("/profile"); revalidatePath("/inbox"); }
  return result;
}

export async function setLeadDirectionAction(previous: LeadContactEditState, form: FormData): Promise<LeadContactEditState> {
  const actor = await requirePlatformStaffActor();
  const fields = exactActionStringFields(form, ["request_id", "lead_id", "expected_direction", "direction"]);
  const input = fields && parseLeadDirectionEdit(fields);
  if (!input) return invalid(previous, fields);
  const result = await setLeadDirection(actor, input);
  if (result.status === "saved") { revalidatePath("/profile"); revalidatePath("/inbox"); }
  return result;
}
