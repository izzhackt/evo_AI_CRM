import "server-only";

import type { ActivePlatformActor } from "../platform-auth";
import { createSupabaseServerClient } from "../supabase/server";
import { parseWaitingChats, withWaitingChatNames, type WaitingChats } from "./today-inbox.ts";
import { readWhatsAppContacts } from "./whatsapp-contact-source.ts";

/**
 * Все чаты без ответа под сессией сотрудника (485). `denied` — ему переписки не читать; сбой и кривой ответ — ошибка.
 * Имя и номер (278) читаются здесь же, вместе с остальными чтениями страницы, а не после них; не прочитались — тема чата.
 */
export async function readWaitingChats(actor: ActivePlatformActor): Promise<WaitingChats | "denied"> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc("staff_waiting_chats_v1", { p_organization_id: actor.organizationId });
  if (error) {
    if (error.code === "42501") return "denied";
    throw new Error("Waiting chats could not be read.");
  }
  const chats = parseWaitingChats(data);
  if (!chats) throw new Error("Waiting chats have an unexpected shape.");
  const contacts = await readWhatsAppContacts(actor, chats.rows.map((chat) => chat.conversationId));
  const names = new Map<string, string>();
  for (const [id, contact] of contacts) {
    const name = contact.name ?? contact.phone;
    if (name) names.set(id, name);
  }
  return withWaitingChatNames(chats, names);
}
