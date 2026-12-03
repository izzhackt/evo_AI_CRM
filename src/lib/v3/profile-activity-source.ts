import "server-only";
import { staffPresentationCan } from "../platform-access.ts";

import type { ActivePlatformActor } from "@/lib/platform-auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  PROFILE_ACTIVITY_PAGE_SIZE,
  parseProfileActivityPage,
  type ProfileActivityCursor,
  type ProfileActivityPage,
} from "@/lib/v3/profile-activity-parse";

export { parseProfileActivityCursor, type ProfileActivityCursor } from "@/lib/v3/profile-activity-parse";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function fail(): never { throw new Error("История дела сейчас недоступна."); }

/** Одна страница журнала дела (`staff_student_case_activity`); права решает база, разбор — `parseProfileActivityPage`. */
export async function readProfileActivity(
  actor: ActivePlatformActor,
  studentCaseId: string,
  cursor: ProfileActivityCursor | null,
): Promise<ProfileActivityPage> {
  if (!staffPresentationCan(actor, "admissions.read") || !UUID.test(studentCaseId)) return fail();
  const client = await createSupabaseServerClient();
  const response = await client.schema("platform").rpc("staff_student_case_activity", {
    p_student_case_id: studentCaseId, p_limit: PROFILE_ACTIVITY_PAGE_SIZE,
    p_before_at: cursor?.at ?? null, p_before_id: cursor?.id ?? null,
  });
  if (response.error) return fail();
  return parseProfileActivityPage(response.data, actor.organizationId, studentCaseId);
}
