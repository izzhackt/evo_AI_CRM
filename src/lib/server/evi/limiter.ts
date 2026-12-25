import "server-only";

/*
 * Лимит вызовов Эви в памяти процесса: не больше 40 ответов на ученика за 10 минут и 50 за сутки, 200 на весь
 * кабинет за сутки. Ключ Claude у Эви и у ИИ-агентов один (решение владельца 25.12.2026), поэтому общий суточный
 * потолок не даёт кабинету выесть месячный лимит, который нужен агентам. Это не учёт денег: жёсткий потолок —
 * месячный лимит организации в Claude Console. Счёт живёт до перезапуска приложения и не хранит ни текстов,
 * ни имён — только время вызовов по идентификатору пользователя.
 */

const STUDENT_WINDOW_MS = 10 * 60_000;
const STUDENT_MAX = 40;
const STUDENT_DAY_MS = 24 * 60 * 60_000;
const STUDENT_DAY_MAX = 50;
const GLOBAL_DAY_MAX = 200;

const perStudent = new Map<string, number[]>();
let global: number[] = [];

function fresh(times: readonly number[], now: number, window: number): number[] {
  return times.filter((time) => now - time < window);
}

/** Резервирует один ответ; false — лимит исчерпан, вызывать модель нельзя. */
export function takeEviSlot(userId: string, now: number = Date.now()): boolean {
  global = fresh(global, now, STUDENT_DAY_MS);
  // У ученика хранятся вызовы за сутки (не больше 50 отметок): из них же считается и окно в 10 минут.
  const mine = fresh(perStudent.get(userId) ?? [], now, STUDENT_DAY_MS);
  const recent = mine.filter((time) => now - time < STUDENT_WINDOW_MS).length;
  if (global.length >= GLOBAL_DAY_MAX || recent >= STUDENT_MAX || mine.length >= STUDENT_DAY_MAX) {
    perStudent.set(userId, mine);
    return false;
  }
  mine.push(now);
  global.push(now);
  perStudent.set(userId, mine);
  if (perStudent.size > 5_000) {
    for (const [key, times] of perStudent) if (fresh(times, now, STUDENT_DAY_MS).length === 0) perStudent.delete(key);
  }
  return true;
}

/** Только для тестов: чистый счётчик. */
export function resetEviSlots(): void {
  perStudent.clear();
  global = [];
}
