import { LEAD_DIRECTIONS } from "./platform-manual-lead-contract.ts";
import { parseSalesUuid } from "./platform-sales-register-contract.ts";

/**
 * Правка телефона и направления лида после создания (миграция 438; боковая панель чата «WhatsApp»,
 * решение владельца 11.12.2026). Коды отказов остаются кодами; слова для человека — только здесь,
 * сырая ошибка базы на экран не попадает.
 */
export type LeadContactEditStatus =
  | "idle" | "saved" | "invalid" | "forbidden" | "stale" | "phone_taken" | "no_client" | "request_conflict" | "unavailable";

export type LeadContactEditState = Readonly<{
  status: LeadContactEditStatus;
  requestId: string;
  /** Записанное значение (для телефона — в виде «+код номер»); null — направление очищено или записи не было. */
  value: string | null;
}>;

export const LEAD_CONTACT_REFUSALS: Readonly<Record<Exclude<LeadContactEditStatus, "idle" | "saved">, string>> = {
  invalid: "Проверьте значение. Для номера нужен код страны, например +996 555 123 456.",
  forbidden: "Нет права менять этого лида.",
  stale: "Данные уже изменили. Обновите карточку и повторите.",
  phone_taken: "Этот номер уже записан у другого клиента.",
  no_client: "У этого лида нет клиента, номер записать некуда.",
  request_conflict: "Этот запрос уже был отправлен с другим значением. Повторите правку.",
  unavailable: "Не удалось сохранить. Повторите позже.",
};

export function leadContactRefusal(status: LeadContactEditStatus): string | null {
  return status === "idle" || status === "saved" ? null : LEAD_CONTACT_REFUSALS[status];
}

export function isLeadDirection(value: unknown): value is keyof typeof LEAD_DIRECTIONS {
  return typeof value === "string" && Object.hasOwn(LEAD_DIRECTIONS, value);
}

// Сообщение базы целиком в экран не идёт; здесь только распознаём наши коды.
export function leadContactErrorStatus(error: Readonly<{ code?: string; message?: string }>): LeadContactEditStatus {
  const message = error.message ?? "";
  switch (error.code) {
    case "42501": return "forbidden";
    case "PT409": return "stale";
    case "55000": return "no_client";
    case "23505": return message.includes("lead_contact_phone_taken") ? "phone_taken" : "unavailable";
    case "22023": return message.includes("lead_contact_request_conflict") ? "request_conflict" : "invalid";
    default: return "unavailable";
  }
}

const PHONE_SHAPE = /^\+?[0-9\s().-]{5,32}$/u;
const digitCount = (value: string) => value.replace(/\D/gu, "").length;

export type LeadPhoneEditInput = Readonly<{ requestId: string; leadId: string; expectedPhone: string | null; phone: string }>;
export type LeadDirectionEditInput = Readonly<{
  requestId: string; leadId: string; expectedDirection: keyof typeof LEAD_DIRECTIONS | null; direction: keyof typeof LEAD_DIRECTIONS | null;
}>;

/** Разбор формы телефона (строго): неизвестные и повторные поля отсекает exactActionStringFields до вызова. База ещё раз проверяет код страны. */
export function parseLeadPhoneEdit(fields: ReadonlyMap<string, string>): LeadPhoneEditInput | null {
  const requestId = parseSalesUuid(fields.get("request_id")), leadId = parseSalesUuid(fields.get("lead_id"));
  const phone = (fields.get("phone") ?? "").trim(), expected = (fields.get("expected_phone") ?? "").trim();
  if (!requestId || !leadId) return null;
  if (!PHONE_SHAPE.test(phone) || digitCount(phone) < 7 || digitCount(phone) > 15) return null;
  if (expected !== "" && !PHONE_SHAPE.test(expected)) return null;
  return { requestId, leadId, expectedPhone: expected === "" ? null : expected, phone };
}

/** Пустое поле — «не выбрано»: для `direction` это очистка направления, для `expected_direction` — «раньше не было». */
export function parseLeadDirectionEdit(fields: ReadonlyMap<string, string>): LeadDirectionEditInput | null {
  const requestId = parseSalesUuid(fields.get("request_id")), leadId = parseSalesUuid(fields.get("lead_id"));
  const expected = fields.get("expected_direction") ?? "", direction = fields.get("direction") ?? "";
  if (!requestId || !leadId || (expected !== "" && !isLeadDirection(expected)) || (direction !== "" && !isLeadDirection(direction))) return null;
  return {
    requestId, leadId,
    expectedDirection: expected === "" ? null : (expected as keyof typeof LEAD_DIRECTIONS),
    direction: direction === "" ? null : (direction as keyof typeof LEAD_DIRECTIONS),
  };
}
