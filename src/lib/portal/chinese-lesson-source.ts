import "server-only";

import { createSupabaseServerClient } from "../supabase/server";
import { parseChineseLessonCard, type ChineseLessonCard } from "./chinese-lesson";

type RpcName = "portal_chinese_lesson_v1" | "portal_chinese_lesson_sign_up_v1" | "portal_chinese_lesson_cancel_v1";

export type ChineseLessonRpcResult =
  | Readonly<{ status: "ok"; card: ChineseLessonCard }>
  /** PT409 `chinese_lesson_changed`: урок снят или заменён. */
  | Readonly<{ status: "changed" }>
  | Readonly<{ status: "unavailable" }>;

/**
 * Один вызов RPC «Китайского» (миграция 417). RPC выводит студента из живой сессии и сам решает, виден ли ему раздел
 * (не клиент — всегда, клиент — с выбором «Китай»; иначе 42501). Здесь — транспорт и строгий разбор ответа. Запись несёт
 * клиентский `p_request_id`, как все записи Портала; идемпотентность держит сама пара «урок, студент».
 */
async function callChineseLessonRpc(name: RpcName, args?: Readonly<{ p_lesson_id: string; p_request_id: string }>): Promise<ChineseLessonRpcResult> {
  try {
    const client = await createSupabaseServerClient();
    const { data, error } = await client.schema("platform").rpc(name, args);
    if (error) return error.code === "PT409" ? { status: "changed" } : { status: "unavailable" };
    const card = parseChineseLessonCard(data);
    return card === null ? { status: "unavailable" } : { status: "ok", card };
  } catch {
    return { status: "unavailable" };
  }
}

/** Карточка «Китайского» студента: ближайший урок и собственная запись; ссылка — только записавшемуся. */
export function readChineseLessonCard(): Promise<ChineseLessonRpcResult> {
  return callChineseLessonRpc("portal_chinese_lesson_v1");
}

export function signUpForChineseLesson(lessonId: string): Promise<ChineseLessonRpcResult> {
  return callChineseLessonRpc("portal_chinese_lesson_sign_up_v1", { p_lesson_id: lessonId, p_request_id: crypto.randomUUID() });
}

export function cancelChineseLessonSignUp(lessonId: string): Promise<ChineseLessonRpcResult> {
  return callChineseLessonRpc("portal_chinese_lesson_cancel_v1", { p_lesson_id: lessonId, p_request_id: crypto.randomUUID() });
}
