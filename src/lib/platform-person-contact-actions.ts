"use server";
import { revalidatePath } from "next/cache";
import { PERSON_CONTACT_FIELDS, parsePersonContactEdit, parsePersonContactTarget, type PersonContactResult } from "./person-contact-contract";
import { requirePlatformStaffActor } from "./platform-guards";
import { exactActionStringFields } from "./server/action-form-fields";
import { readPersonContact, updatePersonContact } from "./v3/person-contact-source";

/** «Изменить» в карточке лида и студента (миграция 457): окно читает значения при открытии и пишет одной командой. */
export async function readPersonContactAction(subject: string, id: string): Promise<PersonContactResult> {
  const actor = await requirePlatformStaffActor();
  const target = parsePersonContactTarget(subject, id);
  return target ? readPersonContact(actor, target) : { status: "invalid" };
}

export async function updatePersonContactAction(form: FormData): Promise<PersonContactResult> {
  const actor = await requirePlatformStaffActor();
  const fields = exactActionStringFields(form, PERSON_CONTACT_FIELDS);
  const edit = fields && parsePersonContactEdit(fields);
  if (!edit) return { status: "invalid" };
  const result = await updatePersonContact(actor, edit);
  // Имя стоит в карточке, на обеих досках и в переписке.
  if (result.status === "ready") for (const path of ["/profile", "/pipeline", "/admissions-pipeline", "/inbox"]) revalidatePath(path);
  return result;
}
