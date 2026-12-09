import "server-only";

import type { ActivePlatformActor } from "../platform-auth.ts";
import {
  parseChineseLessonStaff,
  type ChineseLessonInput,
  type ChineseLessonStaffResult,
} from "../portal/chinese-lesson.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";
import { canUseMarketing } from "./marketing-source.ts";

/**
 * «Китайский» в CRM (миграция 417): урок, число записавшихся и имена. Вкладка живёт в «Маркетинге», поэтому право то же —
 * только настоящий администратор, не просмотр роли (`canUseMarketing`); каждый RPC ещё раз проверяет `admin` в базе.
 * Сбой чтения — `unavailable`, отказ — `forbidden`; нулей наугад нет.
 */
async function call(
  actor: ActivePlatformActor,
  name: "staff_chinese_lesson_v1" | "staff_chinese_lesson_set_v1" | "staff_chinese_lesson_clear_v1",
  args?: Readonly<{ p_starts_at: string; p_title: string | null; p_join_url: string }>,
): Promise<ChineseLessonStaffResult> {
  if (!canUseMarketing(actor)) return { ok: false, reason: "forbidden" };
  try {
    const { data, error } = await (await createSupabaseServerClient()).schema("platform").rpc(name, args);
    if (error) {
      if (error.code === "42501") return { ok: false, reason: "forbidden" };
      return { ok: false, reason: error.code === "22023" ? "invalid" : "unavailable" };
    }
    const staff = parseChineseLessonStaff(data);
    return staff === null ? { ok: false, reason: "unavailable" } : { ok: true, staff };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

export function readChineseLessonStaff(actor: ActivePlatformActor): Promise<ChineseLessonStaffResult> {
  return call(actor, "staff_chinese_lesson_v1");
}

export function setChineseLesson(actor: ActivePlatformActor, input: ChineseLessonInput): Promise<ChineseLessonStaffResult> {
  return call(actor, "staff_chinese_lesson_set_v1", { p_starts_at: input.startsAt, p_title: input.title, p_join_url: input.joinUrl });
}

export function clearChineseLesson(actor: ActivePlatformActor): Promise<ChineseLessonStaffResult> {
  return call(actor, "staff_chinese_lesson_clear_v1");
}
