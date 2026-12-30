import "server-only";

import type { ActivePlatformActor } from "../platform-auth.ts";
import { parseChineseStaffCourses, type ChineseCourseInput, type ChineseStaffCourse } from "../portal/chinese-course.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";
import { canUseMarketing } from "./marketing-source.ts";

export type ChineseCoursesResult =
  | Readonly<{ ok: true; courses: readonly ChineseStaffCourse[] }>
  | Readonly<{ ok: false; reason: "forbidden" | "invalid" | "limit" | "missing" | "unavailable" }>;

/**
 * Курсы китайского в CRM («Маркетинг» → «Китайский»): список с записавшимися, создать и изменить курс, открыть и закрыть
 * набор. Только настоящий администратор (`canUseMarketing`); каждый RPC ещё раз проверяет `admin` в базе.
 */
async function call(
  actor: ActivePlatformActor,
  name: "staff_chinese_courses_v1" | "staff_chinese_course_save_v1" | "staff_chinese_course_set_open_v1",
  args?: Readonly<Record<string, unknown>>,
): Promise<ChineseCoursesResult> {
  if (!canUseMarketing(actor)) return { ok: false, reason: "forbidden" };
  try {
    const { data, error } = await (await createSupabaseServerClient()).schema("platform").rpc(name, args);
    if (error) {
      if (error.code === "42501") return { ok: false, reason: "forbidden" };
      if (error.code === "PT409") return { ok: false, reason: "missing" };
      if (error.code === "22023") return { ok: false, reason: error.message.includes("chinese_course_limit") ? "limit" : "invalid" };
      return { ok: false, reason: "unavailable" };
    }
    const courses = parseChineseStaffCourses(data);
    return courses === null ? { ok: false, reason: "unavailable" } : { ok: true, courses };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

export function readChineseCoursesStaff(actor: ActivePlatformActor): Promise<ChineseCoursesResult> {
  return call(actor, "staff_chinese_courses_v1");
}

export function saveChineseCourse(actor: ActivePlatformActor, input: ChineseCourseInput): Promise<ChineseCoursesResult> {
  return call(actor, "staff_chinese_course_save_v1", {
    p_course_id: input.id, p_title: input.title, p_level: input.level, p_for_whom: input.forWhom,
    p_schedule: input.schedule, p_seats: input.seats, p_program: input.program,
  });
}

export function setChineseCourseOpen(actor: ActivePlatformActor, courseId: string, open: boolean): Promise<ChineseCoursesResult> {
  return call(actor, "staff_chinese_course_set_open_v1", { p_course_id: courseId, p_open: open });
}
