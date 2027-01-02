"use server";
import { revalidatePath } from "next/cache";

import { requirePlatformStaffActor } from "./platform-guards";
import { validateChineseCourseInput, type ChineseCourseInputField } from "./portal/chinese-course";
import { chineseLessonUuid } from "./portal/chinese-lesson";
import { exactActionStringFields } from "./server/action-form-fields";
import { saveChineseCourse, setChineseCourseOpen, type ChineseCoursesResult } from "./v3/chinese-course-source";

export type ChineseCourseFormState = Readonly<{
  status: "idle" | "saved" | "invalid" | "forbidden" | "limit" | "missing" | "unavailable";
  field?: ChineseCourseInputField;
}>;

function outcome(result: ChineseCoursesResult): ChineseCourseFormState {
  if (result.ok) {
    revalidatePath("/marketing");
    return { status: "saved" };
  }
  return { status: result.reason };
}

/** Создать или изменить курс. Форма проверяется строго так же, как в базе; только настоящий администратор. */
export async function saveChineseCourseAction(_previous: ChineseCourseFormState, form: FormData): Promise<ChineseCourseFormState> {
  const actor = await requirePlatformStaffActor();
  const fields = exactActionStringFields(form, ["id", "title", "level", "forWhom", "schedule", "seats", "program"]);
  if (!fields) return { status: "invalid" };
  const checked = validateChineseCourseInput({
    id: fields.get("id"), title: fields.get("title"), level: fields.get("level"), forWhom: fields.get("forWhom"),
    schedule: fields.get("schedule"), seats: fields.get("seats"), program: fields.get("program"),
  });
  if (!checked.ok) return { status: "invalid", field: checked.field };
  return outcome(await saveChineseCourse(actor, checked.value));
}

/** «Закрыть набор» / «Открыть набор». */
export async function setChineseCourseOpenAction(_previous: ChineseCourseFormState, form: FormData): Promise<ChineseCourseFormState> {
  const actor = await requirePlatformStaffActor();
  const fields = exactActionStringFields(form, ["id", "open"]);
  const id = fields ? chineseLessonUuid(fields.get("id")) : null;
  const open = fields?.get("open");
  if (id === null || (open !== "true" && open !== "false")) return { status: "invalid" };
  return outcome(await setChineseCourseOpen(actor, id, open === "true"));
}
