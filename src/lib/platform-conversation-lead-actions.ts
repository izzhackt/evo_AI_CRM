"use server";

import { isStaffPreview, staffHasPermission } from "./platform-access.ts";
import { requirePlatformStaffActor } from "./platform-guards";
import { parseSalesUuid } from "./platform-sales-register-contract";
import { createSupabaseServerClient } from "./supabase/server";

export type OpenConversationLeadResult =
  | Readonly<{ status: "ready"; leadId: string }>
  | Readonly<{ status: "refused"; message: string }>;

const FORBIDDEN = "Нет доступа к карточке этого лида.";
const FAILED = "Карточка не открылась. Повторите.";

/**
 * «WhatsApp» (26.12.2026): карточка лида из чата. Лид уже есть — открывается он, нет — заводится и привязывается к чату
 * (`open_conversation_lead_v1`, миграция 464). Права и поиск дубля решает база.
 */
export async function openConversationLeadAction(conversationId: string, requestId: string): Promise<OpenConversationLeadResult> {
  const actor = await requirePlatformStaffActor();
  const conversation = parseSalesUuid(conversationId);
  const request = parseSalesUuid(requestId);
  if (!conversation || !request) return { status: "refused", message: FAILED };
  if (isStaffPreview(actor) || !staffHasPermission(actor, "lead.sales.workflow.manage")) return { status: "refused", message: FORBIDDEN };
  const client = await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc("open_conversation_lead_v1", {
    p_organization_id: actor.organizationId, p_conversation_id: conversation, p_request_id: request,
  });
  if (error) return { status: "refused", message: error.code === "42501" ? FORBIDDEN : FAILED };
  const leadId = data && typeof data === "object" && !Array.isArray(data) && typeof data.lead_id === "string"
    ? parseSalesUuid(data.lead_id) : null;
  return leadId ? { status: "ready", leadId } : { status: "refused", message: FAILED };
}
