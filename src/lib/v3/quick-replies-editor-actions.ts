"use server";

import { revalidatePath } from "next/cache";

import { requirePlatformMutationCapability } from "@/lib/platform-guards";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { QUICK_REPLIES_ROUTE, quickReplyFailure, type QuickReplyFailure } from "./quick-replies-editor.ts";

/**
 * Тексты и названия экрана «Быстрые ответы». Команду целиком проверяет `quick_replies_command_v1` (миграция 461): право,
 * только прямые дети папки, строгий набор полей, версия и повтор по requestId.
 */
export type QuickReplyCommand =
  | Readonly<{ op: "create_text"; title: string; body: string }>
  | Readonly<{ op: "update"; id: string; expectedVersion: number; title: string; body?: string }>
  | Readonly<{ op: "archive"; id: string; expectedVersion: number }>;

export async function saveQuickReplyAction(requestId: string, command: QuickReplyCommand): Promise<QuickReplyFailure | null> {
  const actor = await requirePlatformMutationCapability("sales.write", QUICK_REPLIES_ROUTE);
  const client = await createSupabaseServerClient();
  const { error } = await client.schema("platform").rpc("quick_replies_command_v1", {
    p_organization_id: actor.organizationId, p_request_id: requestId, p_command: command,
  });
  if (error) return quickReplyFailure(error.code);
  revalidatePath(QUICK_REPLIES_ROUTE);
  return null;
}
