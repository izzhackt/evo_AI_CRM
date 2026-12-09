"use server";

import { revalidatePath } from "next/cache";

import { CHINESE_LESSON_HREF, chineseLessonUuid, type ChineseLessonActionResult } from "./chinese-lesson";
import { chineseLessonAccessForCurrentStudent } from "./chinese-lesson-access";
import {
  cancelChineseLessonSignUp,
  readChineseLessonCard,
  signUpForChineseLesson,
  type ChineseLessonRpcResult,
} from "./chinese-lesson-source";

/**
 * Запись на урок и отмена записи (миграция 417). Граница — в RPC (42501 для студента, которому раздел не виден); здесь
 * студент Портала, проверка id и перевод ответа. Урок снят или заменён (`changed`) — действие отдаёт свежую карточку, и
 * экран показывает новую, а не старую.
 */
async function finish(result: ChineseLessonRpcResult): Promise<ChineseLessonActionResult> {
  if (result.status === "ok") {
    revalidatePath(CHINESE_LESSON_HREF);
    return { ok: true, card: result.card };
  }
  if (result.status === "changed") {
    const fresh = await readChineseLessonCard();
    revalidatePath(CHINESE_LESSON_HREF);
    return { ok: false, reason: "changed", card: fresh.status === "ok" ? fresh.card : null };
  }
  return { ok: false, reason: "unavailable" };
}

async function run(
  lessonId: unknown,
  call: (id: string) => Promise<ChineseLessonRpcResult>,
): Promise<ChineseLessonActionResult> {
  const id = chineseLessonUuid(lessonId);
  if (id === null || !(await chineseLessonAccessForCurrentStudent())) return { ok: false, reason: "unavailable" };
  return finish(await call(id));
}

export async function signUpForChineseLessonAction(lessonId: unknown): Promise<ChineseLessonActionResult> {
  return run(lessonId, signUpForChineseLesson);
}

export async function cancelChineseLessonSignUpAction(lessonId: unknown): Promise<ChineseLessonActionResult> {
  return run(lessonId, cancelChineseLessonSignUp);
}
