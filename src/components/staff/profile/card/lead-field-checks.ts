/**
 * Проверка набранного на карточке лида до отправки (проверка CRM 31.12.2026, п. 12 и 44): какое поле не так и что сделать.
 * Правила суммы, валюты и года — те же, что у сервера (он и решает). Возраст — только подсказка.
 */
import { LEAD_SALE_CONDITION_GROUP_KEYS } from "../../../../lib/lead-sale-conditions-contract.ts";
import { toMinor } from "../../../../lib/lead-sale-conditions-form-values.ts";
import { isStudentAge, STUDENT_AGE } from "../../../../lib/student-age.ts";
import { dirtyGroups, MORE_FIELDS, PRIMARY_FIELDS, type LeadFieldValues } from "./lead-fields.ts";

export type FieldIssue = Readonly<{ key: string; message: string }>;

function moneyIssue(label: string, amount: string, currency: string): string | null {
  const minor = toMinor(amount);
  if (minor === "invalid") return `${label} — число без минуса, не больше двух знаков после запятой.`;
  if (minor === "") return currency === "" ? null : `${label}: введите сумму или уберите валюту.`;
  if (Number(minor) > 1_000_000_000_000) return `${label}: слишком большая сумма.`;
  return currency === "" ? `${label}: выберите валюту.` : null;
}

/** Первое, из-за чего сервер не примет отправку: смотрим только изменённые группы — только они и уходят. */
export function fieldIssue(saved: LeadFieldValues, values: LeadFieldValues): FieldIssue | null {
  const sent = new Set<string>(dirtyGroups(saved, values).flatMap((group) => [...LEAD_SALE_CONDITION_GROUP_KEYS[group]]));
  for (const spec of [...PRIMARY_FIELDS, ...MORE_FIELDS]) {
    if (!sent.has(spec.key)) continue;
    const value = values[spec.key] ?? "";
    const message = spec.kind === "money" ? moneyIssue(spec.label, value, values[spec.currencyKey ?? ""] ?? "")
      : spec.key === "wishes_intake_year" && value !== "" && !/^(19|20|21)\d{2}$/u.test(value) ? "Год поступления — четыре цифры, например 2027."
        : null;
    if (message) return { key: spec.key, message };
  }
  return null;
}

/** Только для нового ввода: то, что пришло из amoCRM, не трогаем. Не запрет — сохранить можно. */
export function ageWarning(saved: string, value: string): string | null {
  const age = value.trim();
  if (age === "" || value === saved || isStudentAge(age)) return null;
  return `Проверьте возраст: обычно это число от ${STUDENT_AGE.min} до ${STUDENT_AGE.max}.`;
}

/** Тоже только подсказка: «Сумма» 0 у нового ввода — почти всегда опечатка (п. 44). */
export function zeroSumWarning(saved: string, value: string): string | null {
  return value !== saved && toMinor(value) === "0" ? "Сумма 0 — проверьте, так ли это." : null;
}
