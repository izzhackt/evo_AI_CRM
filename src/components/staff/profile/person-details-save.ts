import { PERSON_CONTACT_REFUSALS, type PersonContact, type PersonContactResult } from "../../../lib/person-contact-contract.ts";
import type { CaseCostChange, CaseCostSaveStatus } from "../../../lib/platform-case-cost-contract.ts";
import { caseCostWords as words } from "../../../lib/v3/wording.ts";

/**
 * Окно «Данные студента»: имя с контактами и стоимость сохраняются двумя командами. Отправляется только изменённое,
 * а итог называет каждую часть: «Сохранено» не говорится о том, в чём отказано.
 */

const KEYS = ["name", "phone", "email", "direction"] as const;

/** Поля правки контактов; null — ничего не изменено. Поля, которого в окне нет, правка не меняет. */
export function contactChange(contact: PersonContact, typed: FormData): FormData | null {
  const body = new FormData();
  for (const key of KEYS) {
    const before = contact[key] ?? "";
    body.set(`expected_${key}`, before);
    body.set(key, typed.has(key) ? String(typed.get(key)) : before);
  }
  return KEYS.every((key) => String(body.get(key)).trim() === String(body.get(`expected_${key}`)).trim()) ? null : body;
}

export type PersonDetailsOutcome = Readonly<{ done: boolean; saved: boolean; message: string | null }>;

/** null — эту часть не меняли. Обе принятые части — окно закрывается. */
export function personDetailsOutcome(
  contact: PersonContactResult | null,
  cost: CaseCostSaveStatus | null,
): PersonDetailsOutcome {
  const contactFailed = contact !== null && contact.status !== "ready";
  const costFailed = cost !== null && cost !== "saved";
  const saved = (contact !== null && !contactFailed) || cost === "saved";
  if (!contactFailed && !costFailed) return { done: true, saved, message: null };
  const parts: string[] = [];
  if (contact !== null) {
    parts.push(contact.status === "ready" ? words.contactSaved : cost === null
      ? PERSON_CONTACT_REFUSALS[contact.status] : `${words.contactNotSaved} ${PERSON_CONTACT_REFUSALS[contact.status]}`);
  }
  if (cost !== null) {
    parts.push(cost === "saved" ? words.costSaved : contact === null
      ? words.refusals[cost] : `${words.costNotSaved} ${words.refusals[cost]}`);
  }
  return { done: false, saved, message: parts.join(" ") };
}

export function costRefusal(change: CaseCostChange): string | null {
  return change.kind === "invalid" ? words.invalid[change.reason] : null;
}
