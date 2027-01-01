import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

import { KNOWLEDGE_UUID } from "@/lib/knowledge-library-contract";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { isAssistantAudience, parseAssistantPage, type AssistantPage } from "./assistant-knowledge";
import { KnowledgeError, requireKnowledgeAdmin } from "./knowledge-library-source";

/** Отказ базы (`ai_kb_*`) → код «Базы знаний». */
function refuse(error: Readonly<{ code?: string; message?: string }>): never {
  if (error.message === "ai_kb_client_confirmation_required") throw new KnowledgeError("knowledge_client_confirmation", 400);
  if (error.code === "42501") throw new KnowledgeError("knowledge_forbidden", 403);
  if (error.code === "P0002") throw new KnowledgeError("knowledge_not_found", 404);
  if (error.code === "22023") throw new KnowledgeError("knowledge_invalid", 400);
  throw new KnowledgeError("knowledge_unavailable");
}

/** Отметка одной страницы; `null` — у помощника таких страниц не бывает (папка, файл, другой раздел). */
export async function readAssistantPage(actor: ActivePlatformActor, id: string, supplied?: SupabaseClient): Promise<AssistantPage | null> {
  requireKnowledgeAdmin(actor);
  const client = supplied ?? await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc("ai_agent_kb_pages_v1", { p_organization_id: actor.organizationId, p_node_ids: [id] });
  if (error) refuse(error);
  const pages = (data as { pages?: unknown } | null)?.pages;
  if (!Array.isArray(pages)) throw new KnowledgeError("knowledge_response_invalid");
  if (pages.length === 0) return null;
  const page = parseAssistantPage(pages[0]);
  if (!page || page.nodeId !== id) throw new KnowledgeError("knowledge_response_invalid");
  return page;
}

/** Новая отметка. «Можно говорить клиенту» база принимает только с подтверждением. */
export async function markAssistantPage(actor: ActivePlatformActor, id: string, body: unknown, supplied?: SupabaseClient): Promise<AssistantPage> {
  requireKnowledgeAdmin(actor);
  const value = typeof body === "object" && body !== null ? body as Record<string, unknown> : {};
  if (Object.keys(value).some((key) => !["requestId", "audience", "confirmed"].includes(key))
    || typeof value.requestId !== "string" || !KNOWLEDGE_UUID.test(value.requestId) || !isAssistantAudience(value.audience)
    || typeof value.confirmed !== "boolean") throw new KnowledgeError("knowledge_invalid", 400);
  const client = supplied ?? await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc("ai_agent_kb_mark_v1", {
    p_organization_id: actor.organizationId, p_node_id: id, p_audience: value.audience, p_confirm_client: value.confirmed, p_request_id: value.requestId,
  });
  if (error) refuse(error);
  const page = parseAssistantPage((data as { page?: unknown } | null)?.page);
  if (!page || page.nodeId !== id) throw new KnowledgeError("knowledge_response_invalid");
  return page;
}
