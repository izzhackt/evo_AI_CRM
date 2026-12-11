import "server-only";

import type { ActivePlatformActor } from "../platform-auth.ts";
import { decodeTeamChatSearchHits, teamChatSearchQuery, TEAM_CHAT_SEARCH_LIMIT, type TeamChatSearchHit } from "../platform-team-chat-search.ts";
import { staffCanAccessChatChannel } from "../platform-team-chat.ts";
import { TeamChatReadError, teamChatErrorStatus } from "../platform-team-chat-failure.ts";

type RpcClient = { schema(name: "platform"): { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string } | null }> } };

/**
 * Новые сообщения «Командного чата», где есть текст запроса (миграция 434), только из каналов, которые актор читает: права проверяет база
 * (`team_chat_can_access` для каждого канала), здесь они проверены ещё раз по роли. Запрос вне 3..100 знаков в базу не уходит.
 * Ответ читается терпимо: лишние ключи игнорируются, негодная строка отбрасывается.
 */
export async function searchTeamChatMessages(
  actor: ActivePlatformActor, input: Readonly<{ query: string; limit?: number }>, dependencies: Readonly<{ client?: RpcClient }> = {},
): Promise<readonly TeamChatSearchHit[]> {
  const query = teamChatSearchQuery(input.query);
  if (query === null) throw new TeamChatReadError("invalid");
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 20) || 20, 1), TEAM_CHAT_SEARCH_LIMIT);
  // Клиент сервера подгружается, только когда своего не передали: чтение проверяется без Next.
  const client = dependencies.client ?? (await (await import("../supabase/server.ts")).createSupabaseServerClient() as unknown as RpcClient);
  const { data, error } = await client.schema("platform").rpc("team_chat_message_search", {
    p_organization_id: actor.organizationId, p_query: query, p_limit: limit,
  });
  if (error) throw new TeamChatReadError(teamChatErrorStatus(error));
  return decodeTeamChatSearchHits(data).filter((hit) => staffCanAccessChatChannel(actor, hit.channel));
}
