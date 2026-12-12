import "server-only";

import type { ActivePlatformActor } from "@/lib/platform-auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseQuickReplies, type QuickReply } from "./quick-replies.ts";

/**
 * Короткие страницы папки «Базы знаний» с кодом `inbox.quick_replies` (миграция 433). Права проверяет база:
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

/**
 * Тот же список для «/» в «Переписке» (миграция 442): читатель `case_chat_quick_replies_v1` пускает сотрудника с
 * `case.read.full` или `communication.read.full` — куратору с одним правом на дела отказ 433 не нужен. Сессия — самого сотрудника.
 * Отказ или сбой бросает ошибку, а не пустой список: поле «Переписки» тогда остаётся без меню.
 */
export async function readCaseChatQuickReplies(actor: ActivePlatformActor): Promise<QuickReply[]> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc("case_chat_quick_replies_v1", {
    p_organization_id: actor.organizationId,
  });
  if (error) throw new Error("case_chat_quick_replies_unavailable");
  return parseQuickReplies(data);
}
