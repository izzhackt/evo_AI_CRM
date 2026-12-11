import "server-only";

import type { ActivePlatformActor } from "@/lib/platform-auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseQuickReplies, type QuickReply } from "./quick-replies.ts";

/**
 * Короткие страницы папки «Базы знаний» с кодом `inbox.quick_replies` (миграция 432). Права проверяет база:
 * RPC отдаёт список только сотруднику с правом `communication.read.full` (capability `messaging.read` страницы `/inbox`) и только страницы этой папки; чтения «Базы знаний»
 * (`kb_query_v1`) остаются для администратора. Сбой — пустой список: поле ответа без «/» остаётся рабочим.
 */
export async function readInboxQuickReplies(actor: ActivePlatformActor): Promise<QuickReply[]> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc("inbox_quick_replies_v1", {
    p_organization_id: actor.organizationId,
  });
  return error ? [] : parseQuickReplies(data);
}
