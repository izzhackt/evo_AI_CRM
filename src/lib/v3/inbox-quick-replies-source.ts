import "server-only";

import type { ActivePlatformActor } from "@/lib/platform-auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseQuickReplies, parseQuickReplyFiles, type QuickReply } from "./quick-replies.ts";

/**
 * Короткие страницы папки «Базы знаний» с кодом `inbox.quick_replies` (миграция 433). Права проверяет база:
 * RPC отдаёт список только сотруднику с правом `communication.read.full` (capability `messaging.read` страницы `/inbox`) и только страницы этой папки; чтения «Базы знаний»
 * (`kb_query_v1`) остаются для администратора. Сбой — пустой список: поле ответа без «/» остаётся рабочим.
 * Следом идут PDF той же папки (миграция 462): их база отдаёт только тому, кто вправе отправлять (`communication.manual.send`).
 */
export async function readInboxQuickReplies(actor: ActivePlatformActor): Promise<QuickReply[]> {
  const platform = (await createSupabaseServerClient()).schema("platform");
  const args = { p_organization_id: actor.organizationId };
  const [texts, files] = await Promise.all([
    platform.rpc("inbox_quick_replies_v1", args),
    platform.rpc("quick_reply_files_v1", args),
  ]);
  return [
    ...(texts.error ? [] : parseQuickReplies(texts.data)),
    ...(files.error ? [] : parseQuickReplyFiles(files.data)),
  ];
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
