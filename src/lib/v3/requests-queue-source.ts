import "server-only";

import type { ActivePlatformActor } from "../platform-auth";
import { parseRequestsQueue, type RequestSelection, type RequestsQueue } from "../requests-queue-contract";
import { createSupabaseServerClient } from "../supabase/server";
import { parsePortalConsultationRow } from "./requests-source";
import { decodeStudentApplication } from "./student-application-source";

export class RequestsQueueSourceError extends Error {
  constructor(public readonly code: "forbidden" | "invalid" | "unavailable") {
    super("Requests queue unavailable.");
    this.name = "RequestsQueueSourceError";
  }
}

export async function loadScopedRequestsQueue(actor: ActivePlatformActor, selection: RequestSelection): Promise<RequestsQueue> {
  const client = await createSupabaseServerClient();
  // POST: no nullable timestamp/cursor strings in PostgREST's GET query.
  // Миграция 250 (Э3): ответственный, «можно взять», «Ждут разбора / Все» и числа всех вкладок;
  // телефония T9 (staff): лиды `phone_call` и вкладка «Звонки» при включённой телефонии.
  // 377: смещение для номеров страниц. С 28.12.2026 — v5: ещё лиды из Instagram, и читает только администратор.
  const { data, error } = await client.schema("platform").rpc("staff_requests_queue_v5", {
    p_organization_id: actor.organizationId,
    p_source: selection.source,
    p_status: selection.status,
    p_limit: selection.limit,
    ...(selection.cursor ? { p_cursor: selection.cursor } : {}),
    ...(!selection.cursor && selection.page && selection.page > 1 ? { p_offset: (selection.page - 1) * selection.limit } : {}),
  });
  if (error) throw new RequestsQueueSourceError(error.code === "42501" ? "forbidden" : error.code === "22023" ? "invalid" : "unavailable");
  return parseRequestsQueue(data, actor.organizationId, selection, decodeStudentApplication, parsePortalConsultationRow);
}
