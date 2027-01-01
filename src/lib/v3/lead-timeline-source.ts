import "server-only";
import { staffPresentationCan } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth";
import { createSupabaseServerClient } from "../supabase/server";
import { parseLeadTimelineEvents, type LeadTimelineEvent } from "./lead-timeline.ts";

/**
 * События CRM по лиду в окне [from, to] (миграция 432; `to` не задан — по сейчас). Право решает база (то же, что чтение
 * лида); здесь только быстрый отказ без права «Продажи». Сбой чтения — пустой список: лента без событий работает как прежде.
 */
export async function readLeadTimelineEvents(
  actor: ActivePlatformActor,
  leadId: string | null,
  from: string | null,
  to: string | null = null,
): Promise<readonly LeadTimelineEvent[]> {
  if (leadId === null || !staffPresentationCan(actor, "sales.read")) return Object.freeze([]);
  try {
    const { data, error } = await (await createSupabaseServerClient()).schema("platform").rpc("staff_lead_timeline_events_v1", {
      p_organization_id: actor.organizationId,
      p_lead_id: leadId,
      p_from: from,
      p_to: to,
    });
    return error ? Object.freeze([]) : parseLeadTimelineEvents(data);
  } catch {
    return Object.freeze([]);
  }
}
