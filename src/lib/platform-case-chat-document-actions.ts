"use server";
import { resolvePlatformActor } from "./platform-auth";
import { caseChatDocumentTarget, type CaseChatDocumentTarget } from "./platform-case-chat-document";
import { caseChatUuid } from "./platform-case-chat-contract";
import { getPlatformCaseDocumentWorkspace } from "./platform-private-documents";

/**
 * Файл дела из сообщения «Переписки» для окна просмотра. Чтение — прежнее право сотрудника на документы дела
 * (RLS в `staff_student_case_document_workspace`); сами байты окно берёт по прежнему адресу скачивания версии.
 * Любая неудача (нет права, нет файла, не PDF и не фото) — `unavailable`: лента оставляет ссылку на вкладку «Документы».
 */
export async function loadCaseChatDocumentAction(
  studentCaseId: string, documentSlotId: string,
): Promise<{ status: "ready"; target: CaseChatDocumentTarget } | { status: "unavailable" }> {
  try {
    if (!caseChatUuid(studentCaseId) || !caseChatUuid(documentSlotId)) return { status: "unavailable" };
    const authorization = await resolvePlatformActor();
    if (authorization.status !== "authenticated") return { status: "unavailable" };
    const workspace = await getPlatformCaseDocumentWorkspace(authorization.actor, studentCaseId);
    const target = caseChatDocumentTarget(workspace, documentSlotId);
    return target ? { status: "ready", target } : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
}
