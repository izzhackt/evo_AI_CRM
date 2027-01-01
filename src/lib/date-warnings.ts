/**
 * Предупреждения о введённой дате (проверка CRM 31.12.2026, п. 41). Только подсказка: сохранить можно любую дату.
 * `plan` — то, что впереди (следующий шаг, срок платежа, дата связи); `received` — то, что уже случилось (дата продажи и
 * оплаты); `passport` — срок паспорта; `record` — срок уже оплаченного платежа: и прошлое, и будущее обычны, спрашивают
 * только о странном годе. Год далеко от сегодняшнего — почти всегда опечатка.
 */
import { bishkekDay } from "./platform-organization-time.ts";

export type DateWarningKind = "plan" | "received" | "passport" | "record";

export function dateWarning(value: string | null | undefined, kind: DateWarningKind, today: string = bishkekDay()): string | null {
  const match = /^(\d{4})-\d{2}-\d{2}$/u.exec(value ?? "");
  if (!match) return null;
  const day = match[0];
  const year = Number(match[1]);
  const now = Number(today.slice(0, 4));
  const oldest = kind === "received" ? now - 5 : 2000;
  const latest = kind === "received" ? now : kind === "passport" ? now + 15 : now + 2;
  if (year < oldest || year > latest) return "Проверьте год";
  if (kind === "received") return day > today ? "Дата в будущем" : null;
  if (kind === "record" || day >= today) return null;
  return kind === "passport" ? "Паспорт просрочен" : "Дата в прошлом";
}
