import type { PlatformCaseDocumentWorkspace } from "./platform-private-documents";

/** Что окну просмотра нужно знать о файле дела: версия для скачивания, имя и вид (PDF или фото). */
export type CaseChatDocumentTarget = Readonly<{
  versionId: string;
  fileName: string;
  kind: "pdf" | "image";
}>;

/**
 * Файл, который сообщение «Переписки» прикрепляет к делу (ссылка на место документа), — готов ли он открыться в окне.
 * Читает только то, что уже прочитано правом сотрудника (`staff_student_case_document_workspace`): текущая версия места,
 * проверенная и чистая (`downloadReady`), PDF или фото. Иначе null — лента оставит прежнюю ссылку на вкладку «Документы».
 */
export function caseChatDocumentTarget(workspace: PlatformCaseDocumentWorkspace, documentSlotId: string): CaseChatDocumentTarget | null {
  const slot = workspace.slots.find((item) => item.documentSlotId === documentSlotId);
  if (!slot || slot.currentVersionId === null) return null;
  const version = slot.versions.find((item) => item.documentVersionId === slot.currentVersionId);
  if (!version || !version.downloadReady) return null;
  const kind = version.declaredMimeType === "application/pdf" ? "pdf" : version.declaredMimeType.startsWith("image/") ? "image" : null;
  if (kind === null) return null;
  return { versionId: version.documentVersionId, fileName: version.originalFilename, kind };
}
