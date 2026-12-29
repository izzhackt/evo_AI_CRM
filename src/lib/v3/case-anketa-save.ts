/**
 * Одно «Сохранить» в редакторе раздела анкеты поверх прежней команды «одно поле за раз» (30.12.2026): изменённые поля
 * уходят по очереди, каждое с версией, которую вернуло предыдущее. Первый отказ останавливает очередь: что сохранено,
 * что нет и что не отправлялось, называется отдельно - «всё сохранено» здесь не выдумывается.
 */
import type { PlatformStudentProfileFieldOutcome } from "../platform-student-profile-fields.ts";
import type { ProfileFieldKey } from "../student-profile-fields.ts";

export type AnketaChange = Readonly<{ key: ProfileFieldKey; decision: "confirm" | "clear"; value: string }>;

/** Что изменил человек: пустое вместо заполненного - прежняя команда «подтвердить пустое», остальное - «подтвердить значение». */
export function anketaChanges(
  opened: readonly Readonly<{ key: ProfileFieldKey; value: string }>[],
  typed: Readonly<Partial<Record<ProfileFieldKey, string>>>,
): readonly AnketaChange[] {
  return opened.flatMap(({ key, value }): AnketaChange[] => {
    const next = typed[key];
    if (next === undefined || next.trim() === value.trim()) return [];
    const trimmed = next.trim();
    return [trimmed ? { key, decision: "confirm", value: trimmed } : { key, decision: "clear", value: "" }];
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
