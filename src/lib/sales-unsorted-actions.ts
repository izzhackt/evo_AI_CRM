"use server";

import { revalidatePath } from "next/cache";

import { requirePlatformMutationCapability } from "./platform-guards";
import { getPlatformSalesLead, mutatePlatformSalesLeadWorkflow, parsePlatformSalesStage, parsePlatformSalesUuid } from "./platform-sales";
import type { PlatformSalesStage } from "./platform-sales-contract";
import { exactActionStringFields } from "./server/action-form-fields";
import { createSupabaseServerClient } from "./supabase/server";

export type UnsortedTakeState = Readonly<{
  status: "idle" | "taken" | "gone" | "forbidden" | "unavailable";
  leadId: string | null;
}>;

/** «Взять себе» из «Неразобранного»: права и занятость проверяет база (`staff_sales_unsorted_take_v1`, 470). */
export async function takeUnsortedLeadAction(_previous: UnsortedTakeState, form: FormData): Promise<UnsortedTakeState> {
  await requirePlatformMutationCapability("sales.write", "/pipeline");
  const fields = exactActionStringFields(form, ["lead_id", "request_id"]);
  const leadId = parsePlatformSalesUuid(fields?.get("lead_id"));
  const requestId = parsePlatformSalesUuid(fields?.get("request_id"));
  if (!leadId || !requestId) return { status: "unavailable", leadId: null };

  const status = await takeUnsortedLead(leadId, requestId);
  if (status === "taken" || status === "gone") revalidatePath("/pipeline");
  return { status, leadId };
}

async function takeUnsortedLead(leadId: string, requestId: string): Promise<"taken" | "gone" | "forbidden" | "unavailable"> {
  const client = await createSupabaseServerClient();
  const { error } = await client.schema("platform").rpc("staff_sales_unsorted_take_v1", {
    p_lead_id: leadId,
    p_request_id: requestId,
  });
  return !error ? "taken" : error.code === "PT409" ? "gone" : error.code === "42501" ? "forbidden" : "unavailable";
}

export type UnsortedMoveState = Readonly<{
  /** `taken_only` — лид взят, но этап поменять не удалось: он остался на первом этапе. */
  status: "taken" | "moved" | "taken_only" | "gone" | "forbidden" | "unavailable";
}>;

/**
 * Карточку из «Неразобранного» бросили на этап: сначала «Взять себе», затем обычная смена этапа — двумя готовыми командами, каждая со
 * своей квитанцией. Между ними лид перечитывается: версия и следующее действие уходят настоящие, и чужую правку база не затрёт.
 */
export async function takeUnsortedLeadToStageAction(input: Readonly<{
  leadId: string; stage: PlatformSalesStage; takeRequestId: string; moveRequestId: string;
}>): Promise<UnsortedMoveState> {
  const actor = await requirePlatformMutationCapability("sales.write", "/pipeline");
  const leadId = parsePlatformSalesUuid(input?.leadId);
  const stageKey = parsePlatformSalesStage(input?.stage);
  const takeRequestId = parsePlatformSalesUuid(input?.takeRequestId);
  const moveRequestId = parsePlatformSalesUuid(input?.moveRequestId);
  if (!leadId || !stageKey || !takeRequestId || !moveRequestId) return { status: "unavailable" };

  const taken = await takeUnsortedLead(leadId, takeRequestId);
  if (taken === "taken" || taken === "gone") revalidatePath("/pipeline");
  if (taken !== "taken" || stageKey === "new") return { status: taken };
  try {
    const lead = await getPlatformSalesLead(actor, leadId);
    if (lead?.currentOwnerMembershipId !== actor.membershipId) return { status: "taken_only" };
    if (lead.stageKey === stageKey) return { status: "moved" };
    await mutatePlatformSalesLeadWorkflow(actor, {
      leadId, expectedWorkflowVersion: lead.workflowVersion, requestId: moveRequestId, stageKey,
      ownerMembershipId: lead.currentOwnerMembershipId, nextActionText: lead.nextActionText, nextActionDueDate: lead.nextActionDueDate,
      clearNextAction: lead.nextActionText === null, reason: null,
    });
    return { status: "moved" };
  } catch {
    return { status: "taken_only" };
  }
}
