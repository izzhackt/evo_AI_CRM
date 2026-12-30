/**
 * Одно «Сохранить» в редакторе раздела анкеты поверх прежней команды «одно поле за раз» (30.12.2026): изменённые поля
 * уходят по очереди, каждое с версией, которую вернуло предыдущее. Первый отказ останавливает очередь: что сохранено,
 * что нет и что не отправлялось, называется отдельно - «всё сохранено» здесь не выдумывается.
 */
import type { PlatformStudentProfileFieldOutcome } from "../platform-student-profile-fields.ts";
import { normalizeDate, normalizeProfileField, PROFILE_FIELD_BY_KEY, type ProfileFieldKey } from "../student-profile-fields.ts";

export type AnketaChange = Readonly<{ key: ProfileFieldKey; decision: "confirm" | "clear"; value: string }>;

const DATES: ReadonlySet<ProfileFieldKey> = new Set(["date_of_birth", "passport_expiry_date", "desired_start_date"]);
const YES_NO: ReadonlySet<ProfileFieldKey> = new Set(["scholarship_interest", "previous_visa_refusals", "chronic_conditions_allergies"]);

/** Значение в том виде, в каком оно хранится: дата - ISO, «да»/«нет» - Yes/No; прочий текст остаётся как есть. */
export function anketaStored(key: ProfileFieldKey, typed: string): string {
  const text = typed.trim();
  return DATES.has(key) || YES_NO.has(key) ? normalizeProfileField(key, text).value : text;
}

export type AnketaControl = "yesno" | "line" | "long";

/** Чем править поле: три «да/нет» - выбором, длинное и многострочное - большим полем, остальное - строкой. */
export function anketaControl(key: ProfileFieldKey, stored: string): AnketaControl {
  if (YES_NO.has(key)) return "yesno";
  return PROFILE_FIELD_BY_KEY.get(key)!.maxLength > 150 || /[\r\n]/u.test(stored) ? "long" : "line";
}

/** Что стоит в поле при открытии: дата «ДД.ММ.ГГГГ», «Yes»/«No» для выбора; не дата и не «да/нет» - как записано. */
export function anketaInputValue(key: ProfileFieldKey, stored: string): string {
  if (DATES.has(key)) {
    const iso = normalizeDate(stored);
    return iso ? iso.split("-").reverse().join(".") : stored;
  }
  if (YES_NO.has(key)) {
    const answer = anketaStored(key, stored);
    return answer === "Yes" || answer === "No" ? answer : stored;
  }
  return stored;
}

/** Что изменил человек: пустое вместо заполненного - прежняя команда «подтвердить пустое», остальное - «подтвердить значение». */
export function anketaChanges(
  opened: readonly Readonly<{ key: ProfileFieldKey; value: string }>[],
  typed: Readonly<Partial<Record<ProfileFieldKey, string>>>,
): readonly AnketaChange[] {
  return opened.flatMap(({ key, value }): AnketaChange[] => {
    const next = typed[key];
    if (next === undefined) return [];
    const after = anketaStored(key, next);
    if (after === anketaStored(key, value)) return [];
    return [after ? { key, decision: "confirm", value: after } : { key, decision: "clear", value: "" }];
  });
}

export type AnketaSendResult = Readonly<{ status: "saved"; revision: number } | { status: Exclude<PlatformStudentProfileFieldOutcome, "saved"> }>;

export type AnketaSaveOutcome = Readonly<{
  saved: readonly ProfileFieldKey[];
  failed: Readonly<{ key: ProfileFieldKey; status: Exclude<PlatformStudentProfileFieldOutcome, "saved"> }> | null;
  unsent: readonly ProfileFieldKey[];
  revision: number;
}>;

export async function saveAnketaChanges(
  changes: readonly AnketaChange[], revision: number,
  send: (change: AnketaChange, expectedRevision: number) => Promise<AnketaSendResult>,
): Promise<AnketaSaveOutcome> {
  const saved: ProfileFieldKey[] = [];
  let current = revision;
  for (const [index, change] of changes.entries()) {
    const result = await send(change, current).catch((): AnketaSendResult => ({ status: "unavailable" }));
    if (result.status !== "saved") {
      return { saved, failed: { key: change.key, status: result.status }, unsent: changes.slice(index + 1).map((item) => item.key), revision: current };
    }
    saved.push(change.key);
    current = result.revision;
  }
  return { saved, failed: null, unsent: [], revision: current };
}
