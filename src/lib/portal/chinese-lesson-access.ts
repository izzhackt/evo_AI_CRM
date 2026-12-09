import "server-only";

import { redirect } from "next/navigation";

import { requireStudentPortalActor } from "../student-portal-guards";
import { chineseLessonAvailableFor } from "./chinese-lesson";
import { readStudentCountryChoice } from "./country-choice-source";

/**
 * Доступ к разделу «Китайский»: студент не клиент — всегда; клиент — только с выбором страны «Китай» (правило
 * `chineseLessonAvailableFor`, то же, что у CSCA). Выбор читается тем же `readStudentCountryChoice` (React cache), что layout
 * Портала; сбой чтения у клиента считается «не Китай». Layout не перезапускается при клиентской навигации, поэтому
 * проверку делает каждая страница и каждое действие.
 */
export async function chineseLessonAccessForCurrentStudent(): Promise<boolean> {
  const actor = await requireStudentPortalActor();
  // Не клиенту выбор страны не нужен: не читаем его зря.
  if (actor.accessTier === "approved") return true;
  return chineseLessonAvailableFor(actor.accessTier, await readStudentCountryChoice().catch((): null => null));
}

/** Для страниц: студент Портала, которому раздел виден, иначе на «Главную». */
export async function requireChineseLessonPortalActor() {
  const actor = await requireStudentPortalActor();
  if (!(await chineseLessonAccessForCurrentStudent())) redirect("/portal");
  return actor;
}
