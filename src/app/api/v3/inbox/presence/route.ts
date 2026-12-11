import { resolvePlatformActor } from "../../../../../lib/platform-auth.ts";
import { parsePlatformRouteUuid } from "../../../../../lib/platform-communications.ts";
import { createSupabaseServerClient } from "../../../../../lib/supabase/server.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
const STATES = new Set(["viewing", "typing", "left"]);

/**
 * «Смотрит / печатает» в диалоге «WhatsApp»: браузер сообщает состояние сюда, а не в Realtime (решение владельца 11.12.2026).
 * Тело — только `{ conversationId, state }`. Право, имя сотрудника, частоту и рассылку решает база
 * (`platform.inbox_presence_ping_v1`, миграция 434); маршрут ничего не решает сам и не принимает ни имени, ни текста.
 */
export async function POST(request: Request): Promise<Response> {
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return Response.json({ error: "invalid" }, { status: 415, headers: HEADERS });
  }
  const result = await resolvePlatformActor();
  if (result.status === "anonymous") return Response.json({ error: "authentication_required" }, { status: 401, headers: HEADERS });
  if (result.status === "invalid") return Response.json({ error: "unavailable" }, { status: 503, headers: HEADERS });
  const body: unknown = await request.json().catch(() => null);
  const input = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const conversationId = parsePlatformRouteUuid(input.conversationId);
  const state = typeof input.state === "string" && STATES.has(input.state) ? input.state : null;
  if (!conversationId || !state || Object.keys(input).length !== 2) return Response.json({ error: "invalid" }, { status: 400, headers: HEADERS });
  const client = await createSupabaseServerClient();
  const { error } = await client.schema("platform").rpc("inbox_presence_ping_v1", { p_conversation_id: conversationId, p_state: state });
  if (error) {
    const status = error.code === "42501" ? 403 : error.code === "22023" ? 400 : 503;
    return Response.json({ error: status === 403 ? "forbidden" : status === 400 ? "invalid" : "unavailable" }, { status, headers: HEADERS });
  }
  return new Response(null, { status: 204, headers: HEADERS });
}
