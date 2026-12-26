import type { PlatformWhatsAppContact } from "@/lib/platform-communications";

/**
 * Как назвать WhatsApp-чат (просьба владельца 07.10.2026): имя из профиля
 * WhatsApp (или набранное сотрудником), без имени — «WhatsApp»; рядом номер —
 * целиком, «+996 555 12 46 64» (с миграции 416; раньше только код страны и
 * последние шесть цифр), чтобы два клиента с одинаковыми последними четырьмя
 * цифрами не путались. Без строки 278 (не
 * WhatsApp-чат, номер неизвестен, чтение не удалось) — тема чата, как раньше.
 *
 * Instagram Direct приходит через тот же Wazzup (миграция 472): вместо номера
 * база отдаёт «@ник», а тема чата — «Instagram #xxxx».
 */
export type WhatsAppChatTitle = Readonly<{
  name: string;
  phone: string | null;
  /** Чат Instagram; у чатов WhatsApp ключа нет. */
  channel?: "instagram";
}>;

export const WHATSAPP_UNNAMED = "WhatsApp";

const INSTAGRAM_SUBJECT_PATTERN = /^Instagram #[0-9a-f]{4}$/u;

/** Чат Instagram (472) узнаётся по теме «Instagram #xxxx»: её ставит база при создании чата. */
export function chatChannel(subject: string): "instagram" | undefined {
  return INSTAGRAM_SUBJECT_PATTERN.test(subject) ? "instagram" : undefined;
}

export function whatsAppChatTitle(
  subject: string,
  contact: PlatformWhatsAppContact | null | undefined,
): WhatsAppChatTitle {
  if (!contact) {
    return chatChannel(subject)
      ? Object.freeze({ name: subject, phone: null, channel: "instagram" })
      : Object.freeze({ name: subject, phone: null });
  }
  if (contact.phone.startsWith("@")) {
    // Без имени в профиле чат называется самим «@ником»: второй раз рядом он не нужен.
    return contact.name !== null && contact.name !== contact.phone
      ? Object.freeze({ name: contact.name, phone: `Instagram ${contact.phone}`, channel: "instagram" })
      : Object.freeze({ name: contact.phone, phone: "Instagram", channel: "instagram" });
  }
  return Object.freeze({ name: contact.name ?? WHATSAPP_UNNAMED, phone: contact.phone });
}

/** Одной строкой — там, где под номер нет своего места (журнал, ссылка). */
export function whatsAppChatLabel(title: WhatsAppChatTitle): string {
  return title.phone ? `${title.name} · ${title.phone}` : title.name;
}
