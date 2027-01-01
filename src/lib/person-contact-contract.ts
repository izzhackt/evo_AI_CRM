import { isLeadDirection } from "./lead-contact-contract.ts";
import { PERSON_NAME_LIMIT, type LEAD_DIRECTIONS } from "./platform-manual-lead-contract.ts";
import { parseSalesUuid } from "./platform-sales-register-contract.ts";

/**
 * «Изменить» в карточке лида и студента (миграция 457, просьба 23.12.2026): имя, телефон, почта и направление лида.
 * Правила значений (вид номера и почты, чужой контакт, устаревшее значение) держит база; здесь — форма запроса, разбор
 * ответа и слова отказа. Сырая ошибка базы на экран не попадает.
 */
export type PersonContactSubject = "lead" | "case";
export type PersonContactTarget = Readonly<{ subject: PersonContactSubject; id: string }>;
export type PersonContactValues = Readonly<{
  name: string; phone: string | null; email: string | null; direction: keyof typeof LEAD_DIRECTIONS | null;
}>;
/**
 * `hasContact` — телефон и почту есть куда записать (действующий клиент или анкета дела). `otherPhone`, `otherEmail` — в анкете
 * записано другое значение: здесь правится контакт клиента (например, родителя), поле так и подписано.
 */
export type PersonContact = PersonContactValues & Readonly<{ hasContact: boolean; otherPhone: boolean; otherEmail: boolean }>;
export type PersonContactEdit = Readonly<{
  target: PersonContactTarget; requestId: string; expected: PersonContactValues; values: PersonContactValues;
}>;

export const PERSON_CONTACT_REFUSALS = {
  invalid: "Проверьте значения и повторите.",
  name_invalid: `Напишите имя, до ${PERSON_NAME_LIMIT} знаков.`,
  phone_invalid: "Проверьте номер: нужен код страны, например +996 555 123 456. Стереть номер нельзя.",
  email_invalid: "Проверьте почту. Стереть её можно, только если записан телефон.",
  forbidden: "Нет права менять эти данные.",
  stale: "Данные уже изменил кто-то другой. Закройте окно и откройте снова.",
  phone_taken: "Этот номер уже записан у другого клиента.",
  email_taken: "Эта почта уже записана у другого клиента.",
  no_client: "Клиент этой карточки закрыт или объединён, записать некуда.",
  request_conflict: "Этот запрос уже был отправлен с другими значениями. Повторите правку.",
  unavailable: "Не удалось сохранить. Повторите позже.",
} as const;
export type PersonContactRefusal = keyof typeof PERSON_CONTACT_REFUSALS;
export type PersonContactResult =
  | Readonly<{ status: "ready"; contact: PersonContact }>
  | Readonly<{ status: PersonContactRefusal }>;

export const PERSON_CONTACT_FIELDS = [
  "request_id", "subject", "subject_id", "name", "phone", "email", "direction",
  "expected_name", "expected_phone", "expected_email", "expected_direction",
] as const;

const DATABASE_REFUSALS: Readonly<Record<string, PersonContactRefusal>> = {
  person_contact_name_invalid: "name_invalid", person_contact_phone_invalid: "phone_invalid", person_contact_email_invalid: "email_invalid",
  person_contact_phone_taken: "phone_taken", person_contact_email_taken: "email_taken", person_contact_no_client: "no_client",
  person_contact_request_conflict: "request_conflict", person_contact_invalid: "invalid",
};
export function personContactErrorStatus(error: Readonly<{ code?: string; message?: string }>): PersonContactRefusal {
  if (error.code === "42501") return "forbidden";
  if (error.code === "PT409") return "stale";
  const message = error.message ?? "";
  return Object.hasOwn(DATABASE_REFUSALS, message) ? DATABASE_REFUSALS[message] : "unavailable";
}

export function parsePersonContactTarget(subject: unknown, id: unknown): PersonContactTarget | null {
  const parsed = typeof id === "string" ? parseSalesUuid(id) : null;
  return parsed && (subject === "lead" || subject === "case") ? { subject, id: parsed } : null;
}

function parseValues(fields: ReadonlyMap<string, string>, prefix: string): PersonContactValues | null {
  const text = (key: string) => (fields.get(`${prefix}${key}`) ?? "").trim();
  const [name, phone, email, direction] = [text("name"), text("phone"), text("email"), text("direction")];
  if ([name, phone, email].some((value) => value.length > 320) || (direction !== "" && !isLeadDirection(direction))) return null;
  return { name, phone: phone || null, email: email || null, direction: isLeadDirection(direction) ? direction : null };
}

export function parsePersonContactEdit(fields: ReadonlyMap<string, string>): PersonContactEdit | null {
  const target = parsePersonContactTarget(fields.get("subject"), fields.get("subject_id"));
  const requestId = parseSalesUuid(fields.get("request_id"));
  const expected = parseValues(fields, "expected_"), values = parseValues(fields, "");
  return target && requestId && expected && values ? { target, requestId, expected, values } : null;
}

/** Ответ базы — строго: другая запись или неизвестная форма не выдаются за сохранённые значения. */
export function decodePersonContact(raw: unknown, target: PersonContactTarget): PersonContact | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { subject, subject_id, name, phone, email, direction, contact, other_phone, other_email } = raw as Record<string, unknown>;
  const optional = (value: unknown): value is string | null => value === null || typeof value === "string";
  if (subject !== target.subject || subject_id !== target.id || typeof name !== "string" || !optional(phone) || !optional(email)
    || typeof contact !== "boolean" || typeof other_phone !== "boolean" || typeof other_email !== "boolean"
    || (direction !== null && !isLeadDirection(direction))) return null;
  return { name, phone, email, direction, hasContact: contact, otherPhone: other_phone, otherEmail: other_email };
}
