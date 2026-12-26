import "server-only";

import type { ActivePlatformActor } from "@/lib/platform-auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseQuickReplyEntries, type QuickReplyEntry } from "./quick-replies-editor.ts";

/** Список экрана «Быстрые ответы» под сессией сотрудника (миграция 461). `null` — прочитать не удалось. */
export async function readQuickReplyEntries(actor: ActivePlatformActor): Promise<QuickReplyEntry[] | null> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc("quick_replies_manage_v1", { p_organization_id: actor.organizationId });
  return error ? null : parseQuickReplyEntries(data);
}
