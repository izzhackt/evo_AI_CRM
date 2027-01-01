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

/** Предмет из адреса `/portal/csca/<предмет>/...`: только открытый, иначе 404. Математика открыта всегда. */
export async function requireCscaSubject(segment: string): Promise<CscaSubject> {
  const subject = cscaSubjectFromValue(segment);
  if (subject === null) notFound();
  if (subject !== "math" && !(await readCscaSubjects()).includes(subject)) notFound();
  return subject;
}
