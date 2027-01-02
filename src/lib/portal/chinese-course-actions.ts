"use server";

import { revalidatePath } from "next/cache";

import type { ChineseCourseActionResult } from "./chinese-course";
import { CHINESE_LESSON_HREF, chineseLessonUuid } from "./chinese-lesson";
import { chineseLessonAccessForCurrentStudent } from "./chinese-lesson-access";
import {
  cancelChineseCourseSignUp,
  readChineseCourses,
  signUpForChineseCourse,
  type ChineseCourseRpcResult,
} from "./chinese-course-source";

/**
 * Запись на курс и отмена. Граница — в RPC; здесь студент Портала, проверка id и перевод ответа. Набор закрыли, пока
 * карточка была открыта (`closed`), — действие отдаёт свежий список.
 */
async function run(
  courseId: unknown,
  call: (id: string) => Promise<ChineseCourseRpcResult>,
): Promise<ChineseCourseActionResult> {
  const id = chineseLessonUuid(courseId);
  if (id === null || !(await chineseLessonAccessForCurrentStudent())) return { ok: false, reason: "unavailable" };
  const result = await call(id);
  if (result.status === "unavailable") return { ok: false, reason: "unavailable" };
  revalidatePath(CHINESE_LESSON_HREF);
  if (result.status === "ok") return { ok: true, list: result.list };
  const fresh = await readChineseCourses();
  return { ok: false, reason: "closed", list: fresh.status === "ok" ? fresh.list : null };
}

export async function signUpForChineseCourseAction(courseId: unknown): Promise<ChineseCourseActionResult> {
  return run(courseId, signUpForChineseCourse);
}

export async function cancelChineseCourseSignUpAction(courseId: unknown): Promise<ChineseCourseActionResult> {
  return run(courseId, cancelChineseCourseSignUp);
}
