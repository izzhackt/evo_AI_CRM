"use server";

import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";

import { staffCan, staffHasPermission } from "./platform-access";
import { requirePlatformMutationCapability, requirePlatformStaffActor } from "./platform-guards";
import {
  getPlatformSalesLead, mutatePlatformSalesLeadWorkflow, parsePlatformSalesUuid, PlatformSalesWorkflowMutationError,
} from "./platform-sales";
import { isSalesUnsorted } from "./sales-pipeline-steps";
import { createSupabaseServerClient } from "./supabase/server";

/**
 * «Похоже на сотрудничество» в окне помощника: показывать ли метку, может ли сотрудник перевести лид этой кнопкой и не лежит
 * ли он в «Неразобранном» (этап лида без ответственного не меняют, решение владельца 28.12.2026).
 */
export type PartnershipHint = Readonly<{ show: boolean; movable: boolean; unsorted: boolean }>;
export type PartnershipMove = "moved" | "forbidden" | "unsorted" | "failed";

/** Права на чат и сам лид проверяет база (`ai_partnership_hint_v1`); null — не смогли прочитать. */
async function readHint(organizationId: string, conversationId: string) {
  const client = await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc("ai_partnership_hint_v1", {
    p_organization_id: organizationId, p_conversation_id: conversationId,
  });
  const show = (data as { show?: unknown } | null)?.show;
  if (error || typeof show !== "boolean") return null;
  const { leadId, unsorted, moved } = data as { leadId?: unknown; unsorted?: unknown; moved?: unknown };
  return { show, leadId: parsePlatformSalesUuid(leadId), unsorted: unsorted === true, moved: moved === true };
}

export async function loadPartnershipHintAction(conversationId: string): Promise<PartnershipHint | null> {
  const actor = await requirePlatformStaffActor();
  const id = parsePlatformSalesUuid(conversationId);
  if (!id || !actor.organizationId) return null;
  const hint = await readHint(actor.organizationId, id);
  return hint && {
    show: hint.show,
    unsorted: hint.unsorted,
    movable: hint.leadId !== null && staffCan(actor, "sales.write") && staffHasPermission(actor, "lead.sales.workflow.manage"),
  };
}

/** «Не сотрудничество»: метку в этом чате больше не показываем. */
export async function dismissPartnershipHintAction(conversationId: string, reason: string): Promise<boolean> {
  const actor = await requirePlatformMutationCapability("messaging.read", "/inbox");
  const id = parsePlatformSalesUuid(conversationId);
  if (!id || !actor.organizationId || typeof reason !== "string") return false;
  const client = await createSupabaseServerClient();
  const { error } = await client.schema("platform").rpc("ai_partnership_dismiss_v1", {
    p_organization_id: actor.organizationId, p_conversation_id: id, p_reason: reason,
  });
  return !error;
}

/** «Перевести в Сотрудничество»: обычная смена этапа лида этого чата; ответственный и следующее действие не меняются. */
export async function moveToPartnershipAction(conversationId: string): Promise<PartnershipMove> {
  const actor = await requirePlatformMutationCapability("sales.write", "/inbox");
  const id = parsePlatformSalesUuid(conversationId);
  if (!id || !actor.organizationId) return "failed";
  const hint = await readHint(actor.organizationId, id);
  if (!hint) return "failed";
  // Уже переведён (на доске или в карточке, пока метка была открыта) — это то, чего и хотели.
  if (hint.moved) return "moved";
  if (hint.unsorted) return "unsorted";
  if (!hint.leadId) return "failed";
  try {
    const lead = await getPlatformSalesLead(actor, hint.leadId);
    if (!lead) return "forbidden";
    if (isSalesUnsorted(lead.stageKey, lead.currentOwnerMembershipId)) return "unsorted";
    if (lead.stageKey !== "partnership") {
      await mutatePlatformSalesLeadWorkflow(actor, {
        leadId: hint.leadId, expectedWorkflowVersion: lead.workflowVersion, requestId: randomUUID(), stageKey: "partnership",
        ownerMembershipId: lead.currentOwnerMembershipId, nextActionText: lead.nextActionText, nextActionDueDate: lead.nextActionDueDate,
        clearNextAction: lead.nextActionText === null, reason: null,
      });
    }
    revalidatePath("/pipeline");
    return "moved";
  } catch (error) {
    return error instanceof PlatformSalesWorkflowMutationError && error.reason === "forbidden" ? "forbidden" : "failed";
  }
}
