"use server";
import { revalidatePath } from "next/cache";

import { requirePlatformStaffActor } from "./platform-guards";
import {
  chineseLessonUuid,
  validateChineseLessonInput,
  validateChineseRecordingInput,
  type ChineseLessonInputField,
  type ChineseLessonStaffResult,
} from "./portal/chinese-lesson";
import { exactActionStringFields } from "./server/action-form-fields";
import { addChineseRecording, clearChineseLesson, readChineseLessonStaff, removeChineseRecording, setChineseLesson } from "./v3/chinese-lesson-source";

/** Состояние формы «Задать урок»: `field` — первое неверное поле. */
export type ChineseLessonFormState = Readonly<{
  status: "idle" | "saved" | "cleared" | "invalid" | "forbidden" | "unavailable";
  field?: ChineseLessonInputField;
}>;

function outcome(result: ChineseLessonStaffResult, ok: "saved" | "cleared"): ChineseLessonFormState {
  if (result.ok) {
    revalidatePath("/marketing");
    return { status: ok };
  }
  return { status: result.reason };
}

/**
 * «Задать урок» (`staff_chinese_lesson_set_v1`, 417): дата и время по Бишкеку, ссылка https и необязательная тема. Только
 * настоящий администратор (вкладка «Китайский» в «Маркетинге»). Форма проверяется строго так же, как в базе.
 */
export async function setChineseLessonAction(_previous: ChineseLessonFormState, form: FormData): Promise<ChineseLessonFormState> {
  const actor = await requirePlatformStaffActor();
  const fields = exactActionStringFields(form, ["date", "time", "title", "url"]);
  if (!fields) return { status: "invalid" };
  // Идущий урок можно поправить, не трогая время: сравниваем с действующим.
  const current = await readChineseLessonStaff(actor);
  if (!current.ok && current.reason === "forbidden") return { status: "forbidden" };
  const checked = validateChineseLessonInput(
    { date: fields.get("date"), time: fields.get("time"), title: fields.get("title"), url: fields.get("url") },
    new Date(),
    current.ok ? (current.staff.lesson?.startsAt ?? null) : null,
  );
  if (!checked.ok) return { status: "invalid", field: checked.field };
  return outcome(await setChineseLesson(actor, checked.value), "saved");
}

/** «Снять урок» (`staff_chinese_lesson_clear_v1`): записи остаются в базе, студенты урока больше не видят. */
export async function clearChineseLessonAction(_previous: ChineseLessonFormState, form: FormData): Promise<ChineseLessonFormState> {
  const actor = await requirePlatformStaffActor();
  if (!exactActionStringFields(form, [])) return { status: "invalid" };
  return outcome(await clearChineseLesson(actor), "cleared");
}

/** Состояние формы «Записи уроков»: `field` - первое неверное поле. */
export type ChineseRecordingFormState = Readonly<{
  status: "idle" | "added" | "removed" | "invalid" | "forbidden" | "unavailable";
  field?: "title" | "url";
}>;

function recordingOutcome(result: ChineseLessonStaffResult, ok: "added" | "removed"): ChineseRecordingFormState {
  if (result.ok) {
    revalidatePath("/marketing");
    return { status: ok };
  }
  return { status: result.reason };
}

/** «Добавить» запись урока (`staff_chinese_lesson_recording_add_v1`, 422): тема и ссылка https. Только настоящий администратор. */
export async function addChineseRecordingAction(_previous: ChineseRecordingFormState, form: FormData): Promise<ChineseRecordingFormState> {
  const actor = await requirePlatformStaffActor();
  const fields = exactActionStringFields(form, ["title", "url"]);
  if (!fields) return { status: "invalid" };
  const checked = validateChineseRecordingInput({ title: fields.get("title"), url: fields.get("url") });
  if (!checked.ok) return { status: "invalid", field: checked.field };
  return recordingOutcome(await addChineseRecording(actor, checked.value), "added");
}

/** «Убрать» запись из списка (`staff_chinese_lesson_recording_remove_v1`). */
export async function removeChineseRecordingAction(_previous: ChineseRecordingFormState, form: FormData): Promise<ChineseRecordingFormState> {
  const actor = await requirePlatformStaffActor();
  const fields = exactActionStringFields(form, ["id"]);
  const id = fields ? chineseLessonUuid(fields.get("id")) : null;
  if (id === null) return { status: "invalid" };
  return recordingOutcome(await removeChineseRecording(actor, id), "removed");
}
