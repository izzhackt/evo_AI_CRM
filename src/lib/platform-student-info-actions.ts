"use server";
import { revalidatePath } from "next/cache";
import { isStaffPreview, staffHasPermission } from "./platform-access";
import { requirePlatformStaffActor } from "./platform-guards";
import { decodeStudentInfoSaved, parseStudentInfoSave, studentInfoErrorResult, type StudentInfoResult } from "./student-info-contract";
import { createSupabaseServerClient } from "./supabase/server";

/** «Изменить» у раздела сведений студента (миграция 458). Право на само дело проверяет база; просмотр роли не пишет. */
export async function saveStudentInfoAction(input: unknown): Promise<StudentInfoResult> {
  const actor = await requirePlatformStaffActor();
  if (isStaffPreview(actor) || !staffHasPermission(actor, "profile.manage")) return { status: "forbidden" };
  const save = parseStudentInfoSave(input);
  if (!save) return { status: "invalid" };
  try {
    const { data, error } = await (await createSupabaseServerClient()).schema("platform").rpc("save_student_info_v1", {
      p_student_case_id: save.caseId, p_request_id: save.requestId, p_expected_revision: save.revision, p_changes: save.changes,
    });
    if (error) return studentInfoErrorResult(error);
    const result = decodeStudentInfoSaved(data, save);
    if (result.status === "saved") for (const path of ["/profile", "/main", "/admissions-pipeline", "/portal"]) revalidatePath(path);
    return result;
  } catch {
    return { status: "unavailable" };
  }
}
