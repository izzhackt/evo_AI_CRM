import "server-only";

import type { ActivePlatformActor } from "@/lib/platform-auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseOwnQuickReplies, parseQuickReplyEntries, type OwnQuickReplies, type QuickReplyEntry } from "./quick-replies-editor.ts";

/** Общая версия под сессией сотрудника (миграция 461). `null` — прочитать не удалось. */
export async function readQuickReplyEntries(actor: ActivePlatformActor): Promise<QuickReplyEntry[] | null> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc("quick_replies_manage_v1", { p_organization_id: actor.organizationId });
  return error ? null : parseQuickReplyEntries(data);
}

/**
 * Своя версия этого сотрудника (миграция 498): чья она, база берёт из сессии. `none` — своей версии нет: администратор или база,
 * в которой 498 ещё не применена; тогда экран работает с общей, как раньше.
 */
export async function readOwnQuickReplies(actor: ActivePlatformActor): Promise<OwnQuickReplies | "none" | "failed"> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc("quick_replies_own_v1", { p_organization_id: actor.organizationId });
  if (error) return error.code === "PGRST202" || error.code === "42883" ? "none" : "failed";
  return data === null ? "none" : parseOwnQuickReplies(data) ?? "failed";
}
