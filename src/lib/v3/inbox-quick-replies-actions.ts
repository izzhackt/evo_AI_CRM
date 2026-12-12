"use server";

import { requirePlatformStaffActor } from "../platform-guards";
import { readCaseChatQuickReplies, readInboxQuickReplies } from "./inbox-quick-replies-source";
import type { QuickReply } from "./quick-replies.ts";

/** Список для «/» в поле ответа: грузится, когда сотрудник впервые набрал «/», а не с каждой страницей чата. */
export async function loadQuickRepliesAction(): Promise<QuickReply[]> {
  const actor = await requirePlatformStaffActor();
  return readInboxQuickReplies(actor);
}

/** То же для поля «Переписки»: читатель 442 с правом на дела, а не на «WhatsApp». */
export async function loadCaseChatQuickRepliesAction(): Promise<QuickReply[]> {
  const actor = await requirePlatformStaffActor();
  return readCaseChatQuickReplies(actor);
}
