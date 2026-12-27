/**
 * Чаты WhatsApp и Instagram, где клиент ждёт ответа — ответ `platform.staff_waiting_chats_v1` (миграция 485): все такие чаты, которые
 * сотрудник читает в «Сообщениях», с тем, кто за них отвечает. Чтение терпимо к новым ключам, строгое к нужным полям: кривой ответ
 * целиком считается сбоем, а не половиной списка.
 */
export type WaitingChat = Readonly<{
  conversationId: string;
  waitingSince: string;
  /** Продажи или сопровождение: клиент уже студент — куратор, иначе ответственный за лид. */
  section: "sales" | "admissions";
  channel: "whatsapp" | "instagram";
  /** Тема чата — маска («WhatsApp ••••1234»). */
  subject: string;
  /** Имя (или номер) из «Сообщений» (278): читается вместе с чатами; null — не прочиталось. */
  name: string | null;
  studentCaseId: string | null;
  leadId: string | null;
  /** null — никто не отвечает. */
  ownerMembershipId: string | null;
  ownerName: string | null;
}>;

export type WaitingChats = Readonly<{ rows: readonly WaitingChat[]; truncated: boolean }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const record = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const uuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
const uuidOrNull = (value: unknown): value is string | null => value === null || uuid(value);

function parseChat(value: unknown): WaitingChat | null {
  if (!record(value)) return null;
  const { conversation_id, waiting_since, section, channel, subject, student_case_id, lead_id, owner_membership_id, owner_display_name } = value;
  if (!uuid(conversation_id) || typeof waiting_since !== "string" || !Number.isFinite(Date.parse(waiting_since))) return null;
  if ((section !== "sales" && section !== "admissions") || (channel !== "whatsapp" && channel !== "instagram")) return null;
  if (typeof subject !== "string" || !uuidOrNull(student_case_id) || !uuidOrNull(lead_id) || !uuidOrNull(owner_membership_id)) return null;
  if (owner_display_name !== null && typeof owner_display_name !== "string") return null;
  return Object.freeze({
    conversationId: conversation_id,
    waitingSince: waiting_since,
    section,
    channel,
    subject,
    name: null,
    studentCaseId: student_case_id,
    leadId: lead_id,
    ownerMembershipId: owner_membership_id,
    ownerName: owner_display_name,
  });
}

/** null — ответ не той формы. */
export function parseWaitingChats(data: unknown): WaitingChats | null {
  if (!record(data) || typeof data.truncated !== "boolean" || !Array.isArray(data.chats)) return null;
  const rows: WaitingChat[] = [];
  for (const entry of data.chats) {
    const chat = parseChat(entry);
    if (!chat) return null;
    rows.push(chat);
  }
  return Object.freeze({ rows: Object.freeze(rows), truncated: data.truncated });
}

/** Те же чаты с именами там, где они прочитаны. */
export function withWaitingChatNames(chats: WaitingChats, names: ReadonlyMap<string, string>): WaitingChats {
  return Object.freeze({
    ...chats,
    rows: Object.freeze(chats.rows.map((chat) => {
      const name = names.get(chat.conversationId);
      return name ? Object.freeze({ ...chat, name }) : chat;
    })),
  });
}
