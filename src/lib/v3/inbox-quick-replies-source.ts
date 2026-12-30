import "server-only";

import type { ActivePlatformActor } from "@/lib/platform-auth";
import { studentPortalOrigin } from "@/lib/server/student-registration-link";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseQuickReplies, type QuickReply } from "./quick-replies.ts";
import { chatQuickReplies } from "./quick-reply-chat.ts";
import { readQuickReplyPackages } from "./quick-reply-packages-source.ts";

/**
 * Пакеты «Быстрых ответов» для «/» в WhatsApp (миграция 506). Права проверяет база: чужих пакетов она не отдаёт, ссылку на
 * большой файл — только тому, кто вправе отправлять. Сбой — пустой список: поле ответа без «/» остаётся рабочим.
 */
export async function readInboxQuickReplies(actor: ActivePlatformActor): Promise<QuickReply[]> {
  const data = await readQuickReplyPackages(actor);
  return data ? chatQuickReplies(data.packages, studentPortalOrigin()) : [];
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
