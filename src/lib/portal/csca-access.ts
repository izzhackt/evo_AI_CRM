import "server-only";

import { notFound, redirect } from "next/navigation";

import { requireStudentPortalActor } from "../student-portal-guards";
import { cscaSubjectFromValue, type CscaSubject } from "./csca";
import { cscaAvailableFor } from "./csca-home-card";
import { readCscaSubjects } from "./csca-source";
import { readStudentCountryChoice } from "./country-choice-source";

/**
 * Доступ к разделу CSCA по выбору страны (21.11.2026): только Китай. Выбор
 * читается тем же `readStudentCountryChoice` (React cache), что layout кабинета;
 * сбой чтения считается «не Китай». Layout не перезапускается при клиентской
 * навигации, поэтому проверку делает каждая страница и каждое действие.
 */
export async function cscaAccessForCurrentStudent(): Promise<boolean> {
  return cscaAvailableFor(await readStudentCountryChoice().catch((): null => null));
}

/** Для страниц: студент кабинета с выбором «Китай», иначе на «Главную». */
export async function requireCscaStudentPortalActor() {
  const actor = await requireStudentPortalActor();
  if (!(await cscaAccessForCurrentStudent())) redirect("/portal");
  return actor;
}

/**
 * Предмет из адреса `/portal/csca/<предмет>/...`: неизвестный или закрытый — 404, математика открыта всегда.
 * `checked: false` — список открытых не прочитался: это сбой, а не «закрыт», и страница показывает «не удалось
 * загрузить» вместо 404. Само содержимое закрытого предмета база не отдаёт в любом случае.
 */
export async function requireCscaSubject(segment: string): Promise<{ subject: CscaSubject; checked: boolean }> {
  const subject = cscaSubjectFromValue(segment);
  if (subject === null) notFound();
  if (subject === "math") return { subject, checked: true };
  const open = await readCscaSubjects();
  if (open !== null && !open.includes(subject)) notFound();
  return { subject, checked: open !== null };
}
