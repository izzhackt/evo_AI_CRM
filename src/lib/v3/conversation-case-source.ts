import "server-only";

import type { ActivePlatformActor } from "../platform-auth.ts";
import { parsePlatformRouteUuid } from "../platform-communications.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";

/**
 * Дело студента, чей это чат (492). Приём WhatsApp и Instagram чат к делу не привязывает, поэтому дело находит база — по клиенту
 * и только то, которое сотрудник читает. Это ссылка «Открыть дело», а не условие чата: сбой чтения оставляет чат без неё.
 */
export async function readConversationCaseId(actor: ActivePlatformActor, conversationId: string): Promise<string | null> {
  try {
    const { data, error } = await (await createSupabaseServerClient())
      .schema("platform")
      .rpc("staff_conversation_case_v1", { p_organization_id: actor.organizationId, p_conversation_id: conversationId });
    return error ? null : parsePlatformRouteUuid(data);
  } catch {
    return null;
  }
}
