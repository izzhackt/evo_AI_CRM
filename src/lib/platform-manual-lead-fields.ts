import { isLeadChannel, LEAD_CHANNEL_REQUIRED } from "./lead-channel-contract.ts";
import { LEAD_DIRECTIONS, MANUAL_LEAD_SOURCE_REQUIRED, MANUAL_LEAD_SOURCES, PERSON_NAME_LIMIT } from "./platform-manual-lead-contract.ts";
import { parseSalesDate, parseSalesUuid } from "./platform-sales-register-contract.ts";

/** Поля формы «Добавить лида» в порядке на экране: фокус идёт на первое неверное. */
export const MANUAL_LEAD_FIELDS = ["name", "phone", "email", "source", "channel", "owner_id", "direction", "next_action", "due_date"] as const;
export type ManualLeadField = (typeof MANUAL_LEAD_FIELDS)[number];
export type ManualLeadProblems = Partial<Record<ManualLeadField, string>>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/** Тот же номер, что примет база: знаки телефона и от 7 до 15 цифр. */
function validPhone(value: string): boolean {
  const digits = value.replace(/\D/g, "").length;
  return value.length <= 50 && /^\+?[\d\s().-]{7,40}$/.test(value) && digits >= 7 && digits <= 15;
}

/**
 * Что исправить в «Добавить лида», по полям. Одни правила для формы и сервера: форма называет поле до отправки, сервер
 * отвергает то же самое.
 */
export function manualLeadProblems(data: Readonly<{ get(name: string): unknown }>): ManualLeadProblems {
  const raw = (name: ManualLeadField) => { const value = data.get(name); return typeof value === "string" ? value : ""; };
  const text = (name: ManualLeadField) => raw(name).trim();
  const name = text("name"), phone = text("phone"), email = text("email"), direction = text("direction");
  const action = text("next_action"), due = text("due_date");
  const found: ManualLeadProblems = {};
  if (!name) found.name = "Введите имя";
  else if (name.length > PERSON_NAME_LIMIT) found.name = `Сократите имя: не больше ${PERSON_NAME_LIMIT} знаков`;
  if (phone && !validPhone(phone)) found.phone = "Проверьте номер: нужно от 7 до 15 цифр";
  else if (!phone && !email) found.phone = "Введите телефон или email";
  if (email && (email.length > 320 || !EMAIL.test(email))) found.email = "Проверьте email";
  if (!Object.hasOwn(MANUAL_LEAD_SOURCES, text("source"))) found.source = MANUAL_LEAD_SOURCE_REQUIRED;
  if (!isLeadChannel(text("channel"))) found.channel = LEAD_CHANNEL_REQUIRED;
  if (!parseSalesUuid(text("owner_id"))) found.owner_id = "Выберите ответственного";
  if (direction && !Object.hasOwn(LEAD_DIRECTIONS, direction)) found.direction = "Выберите направление из списка";
  if (action.length > 500) found.next_action = "Сократите: не больше 500 знаков";
  else if (!action && due) found.next_action = "Напишите, что сделать";
  if (due && !parseSalesDate(due)) found.due_date = "Проверьте дату";
  else if (action && !due) found.due_date = "Укажите срок";
  for (const field of MANUAL_LEAD_FIELDS) {
    if (!found[field] && CONTROL.test(raw(field))) found[field] = "Уберите служебные символы";
  }
  return found;
}
