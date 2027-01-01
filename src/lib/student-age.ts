/**
 * Возраст ученика — одно правило для всей CRM: в «Новом студенте» его требует форма, на карточке лида это только
 * подсказка (проверка CRM 31.12.2026, п. 44).
 */
export const STUDENT_AGE = Object.freeze({ min: 5, max: 99 });

/** Целое число в пределах возраста ученика. */
export function isStudentAge(text: string): boolean {
  return /^\d{1,2}$/u.test(text) && Number(text) >= STUDENT_AGE.min && Number(text) <= STUDENT_AGE.max;
}
