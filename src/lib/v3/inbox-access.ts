import { isStaffPreview, staffCan, staffCanAccessRoute } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";

/**
 * Presentation decisions of the WhatsApp page that depend only on the actor.
 * The database stays the authority: which conversations a member sees and
 * may answer is decided by the scoped evaluator (migration 492: the sales
 * queue for those who work in sales, a student's chat for the staff of the
 * case); nothing here grants or widens anything.
 */

/**
 * Queue filter of the Admin's role preview: each role previews its own queue.
 * The preview reads as the Admin and has no person behind it, so the students'
 * chats that a curator also gets from the sales queue cannot be told apart
 * there: «Смотреть как» shows them for a real curator.
 */
export function inboxPresentationQueue(
  actor: Pick<ActivePlatformActor, "presentationRole">,
): "sales" | "admissions" | undefined {
  return actor.presentationRole === "sales" || actor.presentationRole === "admissions" ? actor.presentationRole : undefined;
}

/**
 * Whether the composer is offered at all (06.10.2026, the chat replaces the
 * «Ответ и отправка» block). A role preview never sends — the server action
 * refuses it too — and a member without `communication.manual.send` reads
 * only. The chat's own facts (a customer message, the session, open) are
 * decided by the page from the read model.
 */
export function inboxReplyActor(
  actor: ActivePlatformActor,
): "allowed" | "preview" | "no_permission" {
  if (isStaffPreview(actor)) return "preview";
  return staffCan(actor, "messaging.send") ? "allowed" : "no_permission";
}

/**
 * Whether the «ночью отвечает автоответчик» chip of the chat header is read at
 * all: the autoresponder belongs to the sales assistant, so only for those who
 * may open its page, and never in a chat it cannot answer (receive only).
 */
export function inboxReadsNightReply(actor: ActivePlatformActor, receiveOnly: boolean): boolean {
  return !receiveOnly && staffCanAccessRoute(actor, "/ai-agent");
}
