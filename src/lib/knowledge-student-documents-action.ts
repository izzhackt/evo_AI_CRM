"use server";

import type { KnowledgeFile } from "@/components/staff/FileManager";

import { parsePlatformAdmissionsUuid } from "./platform-admissions";
import { isStaffPreview, staffHasPermission, staffPresentationCan } from "./platform-access.ts";
import { requirePlatformStaffActor } from "./platform-guards";
import { readKnowledgeCaseDocuments } from "./v3/knowledge-source";

export type StudentFolderFilesResult =
  | Readonly<{ status: "ok"; files: readonly KnowledgeFile[] }>
  | Readonly<{ status: "forbidden" | "unavailable" }>;

/**
 * «База знаний → Документы → Студенты»: файлы одного дела, когда папку студента открыли.
 * Тот же канонический срез, что вкладка «Документы» в деле (права и RLS проверяет база); второй копии нет.
 */
export async function loadStudentFolderFilesAction(caseId: string): Promise<StudentFolderFilesResult> {
  const actor = await requirePlatformStaffActor();
  const previewAllows = !isStaffPreview(actor) || staffPresentationCan(actor, "documents.read");
  if (!staffHasPermission(actor, "document.read.full") || !previewAllows
    || !staffPresentationCan(actor, "admissions.read")) return { status: "forbidden" };
  const id = parsePlatformAdmissionsUuid(caseId);
  if (!id) return { status: "unavailable" };
  try {
    const documents = await readKnowledgeCaseDocuments(actor, id);
    return {
      status: "ok",
      files: documents.map((document) => ({
        id: `student-file-${document.versionId}`,
        folderId: `student-${document.caseId}`,
        name: document.name,
        addedAt: document.addedAt,
        size: document.size,
        kind: "student" as const,
        version: null,
        currentVersionId: document.versionId,
        downloadHref: document.downloadReady ? `/api/v2/document-versions/${document.versionId}/download` : null,
        renameRequestId: null,
        moveRequestId: null,
        archiveRequestId: null,
        uploadRequestId: null,
      })),
    };
  } catch {
    return { status: "unavailable" };
  }
}
