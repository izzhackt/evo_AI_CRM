import "server-only";

import type { ActivePlatformActor } from "@/lib/platform-auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseQuickReplyPackages, type QuickReplyPackages } from "./quick-reply-packages.ts";

/** Пакеты этого сотрудника под его сессией (миграция 506). `null` — прочитать не удалось. */
export async function readQuickReplyPackages(actor: ActivePlatformActor): Promise<QuickReplyPackages | null> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc("quick_reply_packages_v1", { p_organization_id: actor.organizationId });
  return error ? null : parseQuickReplyPackages(data);
}
