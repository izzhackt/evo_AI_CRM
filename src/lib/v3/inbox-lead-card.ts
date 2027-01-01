/**
 * Открыта ли сотруднику карточка лида этого чата (№17, №22; `staff_conversation_lead_card_v1`). Правило то же, что у страницы
 * профиля, и решает его база; здесь — разбор ответа и что от этого меняется в чате. Чистые функции без Supabase.
 */
import type { InboxView } from "../../components/staff/Inbox.tsx";
import { DIAL_OFF, type DialOptions } from "./telephony-dial.ts";
import { inboxLeadCardWords } from "./wording.ts";

const CARDS = ["open", "no_page", "unowned", "other_owner", "unavailable"] as const;
export type InboxLeadCard = (typeof CARDS)[number];

/** Ответ про другого лида (чат перепривязали между чтениями) или не той формы — `null`: чат остаётся как был. */
export function parseInboxLeadCard(data: unknown, leadId: string): InboxLeadCard | null {
  if (typeof data !== "object" || data === null) return null;
  const { lead_id: answered, card } = data as Record<string, unknown>;
  return answered === leadId ? CARDS.find((one) => one === card) ?? null : null;
}

/**
 * Лид, который сотруднику не открыт, не предлагают ни карточкой, ни «Заметкой», ни «Позвонить» (набор требует того же права).
 * Тому, кто ведёт продажи, сказано почему; куратору чужого лида это ни о чём не говорит. `no_page` — лид открыт, но страницы
 * у него нет (стал студентом): прячется только ссылка, заметка и звонок работают. `leadId` — для ссылки на карточку.
 */
export function inboxChatForLeadCard(card: InboxLeadCard | null, chat: Readonly<{
  view: InboxView; dial: DialOptions; leadId: string | null; worksSales: boolean;
}>): Readonly<{ view: InboxView; dial: DialOptions; leadId: string | null; note: string | null }> {
  const { view, dial, leadId, worksSales } = chat;
  if (card === null || card === "open") return { view, dial, leadId, note: null };
  if (card === "no_page") return { view, dial, leadId: null, note: null };
  const selected = view.selected && { ...view.selected, chat: { ...view.selected.chat, noteComposer: null } };
  const note = worksSales && card !== "unavailable" ? inboxLeadCardWords[card] : null;
  return { view: { ...view, selected }, dial: DIAL_OFF, leadId: null, note };
}
