import "server-only";

import type { ActivePlatformActor } from "../platform-auth.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";
import { parseInboxLeadCard, type InboxLeadCard } from "./inbox-lead-card.ts";

/** Открыта ли этому сотруднику карточка лида чата (№17, №22). Не прочиталось — `null`: чат показывается как раньше. */
export async function readInboxLeadCard(actor: ActivePlatformActor, conversationId: string, leadId: string): Promise<InboxLeadCard | null> {
  try {
    const { data, error } = await (await createSupabaseServerClient())
      .schema("platform")
      .rpc("staff_conversation_lead_card_v1", { p_organization_id: actor.organizationId, p_conversation_id: conversationId });
    return error ? null : parseInboxLeadCard(data, leadId);
  } catch {
    return null;
  }
}
