import "server-only";

import { createSupabaseServerClient } from "../supabase/server";
import { parseChineseCourseList, type ChineseCourseList } from "./chinese-course";

type RpcName = "portal_chinese_courses_v1" | "portal_chinese_course_sign_up_v1" | "portal_chinese_course_cancel_v1";

export type ChineseCourseRpcResult =
  | Readonly<{ status: "ok"; list: ChineseCourseList }>
  /** PT409 `chinese_course_closed`: набор закрыли. */
  | Readonly<{ status: "closed" }>
  | Readonly<{ status: "unavailable" }>;

/**
 * Один вызов RPC курсов китайского. Студента и право на раздел решает база (та же проверка, что у урока 417); здесь —
 * транспорт и разбор ответа.
 */
async function callCourseRpc(name: RpcName, args?: Readonly<{ p_course_id: string; p_request_id: string }>): Promise<ChineseCourseRpcResult> {
  try {
    const client = await createSupabaseServerClient();
    const { data, error } = await client.schema("platform").rpc(name, args);
    if (error) return error.code === "PT409" ? { status: "closed" } : { status: "unavailable" };
    const list = parseChineseCourseList(data);
    return list === null ? { status: "unavailable" } : { status: "ok", list };
  } catch {
    return { status: "unavailable" };
  }
}

export function readChineseCourses(): Promise<ChineseCourseRpcResult> {
  return callCourseRpc("portal_chinese_courses_v1");
}

export function signUpForChineseCourse(courseId: string): Promise<ChineseCourseRpcResult> {
  return callCourseRpc("portal_chinese_course_sign_up_v1", { p_course_id: courseId, p_request_id: crypto.randomUUID() });
}

export function cancelChineseCourseSignUp(courseId: string): Promise<ChineseCourseRpcResult> {
  return callCourseRpc("portal_chinese_course_cancel_v1", { p_course_id: courseId, p_request_id: crypto.randomUUID() });
}
