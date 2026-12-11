import "server-only";
import { isStaffPreview, staffHasPermission } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import {
  isLeadDirection, leadContactErrorStatus,
  type LeadContactEditState, type LeadContactEditStatus, type LeadDirectionEditInput, type LeadPhoneEditInput,
} from "../lead-contact-contract.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";

/**
 * Телефон и направление лида после создания (миграция 439, `set_lead_phone_v1` / `set_lead_direction_v1`).
 * Право проверяет база (`lead.sales.workflow.manage` на этом лиде); просмотр роли для базы неотличим
 * от admin, поэтому отказ — здесь, до любого вызова. Беседы и их привязки эта правка не трогает.
 */
type Target = Readonly<{ field: "phone" | "direction"; requestId: string; leadId: string }>;
type Called = Readonly<{ status: LeadContactEditStatus; raw: Record<string, unknown> | null }>;

const fail = (requestId: string, status: LeadContactEditStatus): LeadContactEditState => ({ status, requestId, value: null });

async function callRpc(actor: ActivePlatformActor, target: Target, name: string, args: Record<string, unknown>): Promise<Called> {
  if (isStaffPreview(actor) || !staffHasPermission(actor, "lead.sales.workflow.manage")) return { status: "forbidden", raw: null };
  try {
    const { data, error } = await (await createSupabaseServerClient()).schema("platform").rpc(name, args);
    if (error) return { status: leadContactErrorStatus(error), raw: null };
    if (!data || typeof data !== "object" || Array.isArray(data) || data.status !== "saved" || data.lead_id !== target.leadId
      || data.request_id !== target.requestId || data.field !== target.field) return { status: "unavailable", raw: null };
    return { status: "saved", raw: data as Record<string, unknown> };
  } catch {
    return { status: "unavailable", raw: null };
  }
}

export async function setLeadPhone(actor: ActivePlatformActor, input: LeadPhoneEditInput): Promise<LeadContactEditState> {
  const result = await callRpc(actor, { field: "phone", ...input }, "set_lead_phone_v1", {
    p_lead_id: input.leadId, p_request_id: input.requestId, p_expected_phone: input.expectedPhone, p_phone: input.phone,
  });
  if (result.status !== "saved") return fail(input.requestId, result.status);
  const phone = result.raw?.phone;
  return typeof phone === "string" && /^\+[1-9][0-9]{6,14}$/u.test(phone)
    ? { status: "saved", requestId: input.requestId, value: phone } : fail(input.requestId, "unavailable");
}

export async function setLeadDirection(actor: ActivePlatformActor, input: LeadDirectionEditInput): Promise<LeadContactEditState> {
  const result = await callRpc(actor, { field: "direction", ...input }, "set_lead_direction_v1", {
    p_lead_id: input.leadId, p_request_id: input.requestId, p_expected_direction: input.expectedDirection, p_direction: input.direction,
  });
  if (result.status !== "saved") return fail(input.requestId, result.status);
  const direction = result.raw?.direction;
  if (direction === null) return { status: "saved", requestId: input.requestId, value: null };
  return isLeadDirection(direction) ? { status: "saved", requestId: input.requestId, value: direction } : fail(input.requestId, "unavailable");
}
