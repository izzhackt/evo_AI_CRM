"use server";

import { revalidatePath } from "next/cache";

import { requirePlatformMutationCapability } from "./platform-guards";
import { parsePlatformSalesUuid } from "./platform-sales";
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

  const client = await createSupabaseServerClient();
  const { error } = await client.schema("platform").rpc("staff_sales_unsorted_take_v1", {
    p_lead_id: leadId,
    p_request_id: requestId,
  });
  const status = !error ? "taken" : error.code === "PT409" ? "gone" : error.code === "42501" ? "forbidden" : "unavailable";
  if (status === "taken" || status === "gone") revalidatePath("/pipeline");
  return { status, leadId };
}
