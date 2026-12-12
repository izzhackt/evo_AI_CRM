import "server-only";

import type { ActivePlatformActor } from "../platform-auth.ts";
import { parseCaseChatQueue, type CaseChatQueue } from "../platform-case-chat-contract.ts";
import type { createSupabaseServerClient } from "../supabase/server.ts";
import {
  caseChatMessageSearchTerm, decodeCaseChatMessageHits, CASE_CHAT_MESSAGE_HITS_SHOWN, type CaseChatMessageHit,
} from "./case-chat-search.ts";

/** Просим с запасом: часть дел список уже показал по имени, и после отбора должно остаться до `CASE_CHAT_MESSAGE_HITS_SHOWN`. */
const ASKED = CASE_CHAT_MESSAGE_HITS_SHOWN + 10;

/**
 * «Найдено в сообщениях» (443): дела, где искомое слово есть в тексте переписки. Читает сотрудник от своего имени (клиент
 * запроса, не сервисный ключ); права проверяет база (`case.read.full` на деле, только дела в работе), очередь сужает так же,
 * как список. Дополнение к списку по имени, поэтому сбой, ещё не применённая миграция или запрос короче 3 знаков дают пустой
 * ответ, а не ошибку списка.
 */
export async function readCaseChatMessageHits(
  _actor: ActivePlatformActor, query: string | null, queue: CaseChatQueue,
  dependencies: Readonly<{ client?: Awaited<ReturnType<typeof createSupabaseServerClient>> }> = {},
): Promise<readonly CaseChatMessageHit[]> {
  const term = caseChatMessageSearchTerm(query);
  if (term === null || parseCaseChatQueue(queue) === null) return [];
  try {
    // Динамический вход оставляет чистые разборы проверяемыми в Node (как в platform-communications).
    const client = dependencies.client ?? await (await import("../supabase/server.ts")).createSupabaseServerClient();
    const { data, error } = await client.schema("platform").rpc("staff_case_chat_message_search_v1", {
      p_query: term,
      p_await_state: queue === "all" ? null : queue,
      p_limit: ASKED,
    });
    return error ? [] : decodeCaseChatMessageHits(data, ASKED);
  } catch {
    return [];
  }
}
