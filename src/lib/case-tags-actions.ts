"use server";

/**
 * «Теги» в «Сведениях» дела (миграция 397): поставить тег (из списка или новое имя) и снять его. Те же правила, что у
 * platform-case-direction-actions.ts: точные поля, идентификатор запроса из формы, просмотр роли ничего не пишет, «сохранено» —
 * только по расписке базы; при неизвестном исходе идентификатор тот же, и повтор не запишет второй раз. Право решает база
 * (`case.update.append` по делу); здесь — дешёвый отказ до обращения к ней.
 */
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";

import { caseTagWriteMessage, cleanCaseTagName, isCaseTagId, type CaseTag, type CaseTagWriteStatus } from "./case-tags-contract.ts";
import { isStaffPreview, staffHasPermission } from "./platform-access.ts";
import { requirePlatformStaffActor } from "./platform-guards";
import { exactActionStringFields } from "./server/action-form-fields";
import { writeCaseTag } from "./v3/case-tags-source";

export type CaseTagActionState = Readonly<{
  status: "idle" | CaseTagWriteStatus;
  requestId: string;
  message: string | null;
  tag: CaseTag | null;
}>;

function outcome(status: CaseTagWriteStatus, requestId: string | null, tag: CaseTag | null = null): CaseTagActionState {
  const done = status === "saved" || status === "unchanged";
  // Записанным или отвергнутым запросом второй раз не пишем; неизвестный исход повторяется тем же идентификатором.
  const next = done || status === "request_conflict" || requestId === null ? randomUUID() : requestId;
  return { status, requestId: next, message: caseTagWriteMessage(status), tag };
}

async function act(operation: "add" | "remove", form: FormData, keys: readonly string[]): Promise<CaseTagActionState> {
  const actor = await requirePlatformStaffActor();
  const fields = exactActionStringFields(form, keys);
  const rawRequest = fields?.get("request_id");
  const requestId = isCaseTagId(rawRequest) ? rawRequest : null;
  if (isStaffPreview(actor)) return outcome("preview", requestId);
  if (!staffHasPermission(actor, "case.update.append")) return outcome("forbidden", requestId);
  const studentCaseId = fields?.get("student_case_id");
  const rawTag = fields?.get("tag_id") ?? "";
  const rawName = fields?.get("new_name") ?? "";
  const tagId = rawTag === "" ? null : isCaseTagId(rawTag) ? rawTag : undefined;
  const newName = operation === "add" && rawName !== "" ? cleanCaseTagName(rawName) : null;
  // Ровно одно: тег из списка или новое имя (снятие — только тег).
  const shapeOk = operation === "remove" ? tagId !== null : (tagId === null) !== (newName === null) && !(rawName !== "" && newName === null);
  if (!fields || !requestId || !isCaseTagId(studentCaseId) || tagId === undefined || !shapeOk) return outcome("invalid", requestId);
  const result = await writeCaseTag(actor, operation, { studentCaseId, tagId, newName, requestId });
  if (result.status === "saved" || result.status === "unchanged") revalidatePath("/profile");
  return outcome(result.status, requestId, result.tag);
}

export async function addCaseTagAction(_previous: CaseTagActionState, form: FormData): Promise<CaseTagActionState> {
  return act("add", form, ["student_case_id", "tag_id", "new_name", "request_id"]);
}

export async function removeCaseTagAction(_previous: CaseTagActionState, form: FormData): Promise<CaseTagActionState> {
  return act("remove", form, ["student_case_id", "tag_id", "request_id"]);
}
