import { isStaffPreview, staffHasPermission, staffPresentationCan } from "../platform-access.ts";
import "server-only";

import type { ActivePlatformActor } from "../platform-auth.ts";
import type {
  KnowledgeCompanyWorkspace,
  KnowledgeStudent,
} from "./knowledge-source.ts";

export type V3KnowledgeDocumentSurface = Readonly<{
  company: KnowledgeCompanyWorkspace | null;
  students: readonly KnowledgeStudent[];
}>;

export type V3KnowledgeSurface = Readonly<{
  documents: V3KnowledgeDocumentSurface | null;
  canReadDocuments: boolean;
  canManageDocuments: boolean;
  canReadCompanyFiles: boolean;
  canManageCompanyFiles: boolean;
  canUploadCompanyFiles: boolean;
  canDownloadCompanyFiles: boolean;
}>;

export type V3KnowledgeSurfaceReaders = Readonly<{
  readCompany: (actor: ActivePlatformActor) => Promise<KnowledgeCompanyWorkspace>;
  readStudents: (actor: ActivePlatformActor) => Promise<readonly KnowledgeStudent[]>;
}>;

export async function loadV3KnowledgeSurface(
  actor: ActivePlatformActor,
  readers: V3KnowledgeSurfaceReaders,
): Promise<V3KnowledgeSurface> {
  const previewAllowsDocuments = !isStaffPreview(actor) || staffPresentationCan(actor, "documents.read");
  const canReadDocuments = staffHasPermission(actor, "document.read.full") && previewAllowsDocuments;
  const canReadCompanyFiles = staffHasPermission(actor, "company.file.read") && previewAllowsDocuments;

  const documents = canReadDocuments || canReadCompanyFiles
    ? await Promise.all([
        canReadCompanyFiles ? readers.readCompany(actor) : null,
        canReadDocuments && staffPresentationCan(actor, "admissions.read") ? readers.readStudents(actor) : [],
      ]).then(([company, students]) => ({
        company,
        students,
      }))
    : null;

  return {
    documents,
    canReadDocuments,
    canReadCompanyFiles,
    canManageCompanyFiles: !isStaffPreview(actor) && staffHasPermission(actor, "company.file.manage"),
    canUploadCompanyFiles: !isStaffPreview(actor) && staffHasPermission(actor, "company.file.upload"),
    canDownloadCompanyFiles: staffHasPermission(actor, "company.file.download") && previewAllowsDocuments,
    canManageDocuments: !isStaffPreview(actor) && staffPresentationCan(actor, "documents.write"),
  };
}
