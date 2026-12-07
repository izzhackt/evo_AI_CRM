import type { DocumentPresence } from "@/lib/v3/wording";
import type { PlatformDocumentReview, PlatformDocumentSlotStatus } from "@/lib/platform-private-documents";
import type { DocumentGroupCode, DocumentKindCode } from "@/lib/portal/document-catalog";

export type DocumentCaseLinkTargetKind = "university_application" | "visa_case";

export type DocumentCaseLinkTarget = Readonly<{
  kind: DocumentCaseLinkTargetKind;
  id: string;
  label: string;
  linked: boolean;
  requestId: string | null;
}>;

type DocumentItemBase = Readonly<{
  /** Canonical platform.document_slots id; never shown to staff. */
  id: string;
  name: string;
  /** Server-generated idempotency key. null means uploads must fail closed. */
  uploadRequestId: string | null;
  /** Server-generated command ids; null means metadata writes must fail closed. */
  metadataRequestId: string | null;
  removalRequestId: string | null;
  groupLabel: string;
  /** Код вида из каталога (406); null — пункт без кода. Есть в модели, на экран идёт только через форму изменения. */
  kindCode: DocumentKindCode | null;
  /** Код группы (406); null — группа вне каталога. */
  groupCode: DocumentGroupCode | null;
  intentKind: "baseline" | "custom";
  version: number;
  status: PlatformDocumentSlotStatus;
  caseLinkTargets: readonly DocumentCaseLinkTarget[];
}>;

export type AbsentDocumentItem = DocumentItemBase & Readonly<{
  presence: Extract<DocumentPresence, "absent">;
  currentVersionId: null;
  downloadReady: false;
}>;

export type PresentDocumentItem = DocumentItemBase & Readonly<{
  presence: Extract<DocumentPresence, "present">;
  /** The current canonical platform.document_versions id. */
  currentVersionId: string;
  currentVersionNumber: number;
  currentFilename: string;
  /** When the current version was uploaded (`document_versions.created_at`): the row's date (Э8.1). */
  currentVersionCreatedAt: string;
  latestReview: PlatformDocumentReview | null;
  /** A new review is allowed only for the current submitted version. */
  reviewRequestId: string | null;
  /** True only after the server confirms private-Storage download readiness. */
  downloadReady: boolean;
}>;

/**
 * The union prevents an absent document from accidentally receiving a download
 * link and prevents a present document from existing without a canonical
 * current version.
 */
export type DocumentItem = AbsentDocumentItem | PresentDocumentItem;

export type ActiveDocumentGroup = Readonly<{
  kind: "active";
  title: string;
  items: readonly DocumentItem[];
}>;

export type RemovedDocumentVersion = Readonly<{
  /** Canonical platform.document_versions id. */
  id: string;
  versionNumber: number;
  filename: string;
  submittedBy: string;
  submittedAt: string;
  /** True only after canonical private Storage confirms safe download. */
  downloadReady: boolean;
}>;

/**
 * Read-only projection of a removed case-local checklist item. It intentionally
 * has no upload, metadata, removal or other command request identifiers.
 */
export type RemovedDocumentItem = Readonly<{
  id: string;
  name: string;
  groupLabel: string;
  intentKind: "baseline" | "custom";
  removedAt: string;
  removalReason: string;
  versions: readonly RemovedDocumentVersion[];
}>;

export type RemovedDocumentGroup = Readonly<{
  kind: "removed";
  title: string;
  items: readonly RemovedDocumentItem[];
}>;

export type DocumentGroup = ActiveDocumentGroup | RemovedDocumentGroup;

export type DocumentUploadAccess = "allowed" | "forbidden" | "closed";

/**
 * One approved country requirement version a staff operator could apply to
 * seed this case's baseline checklist. Server-formatted so the client only
 * ever renders an opaque label, never composes route/version text itself.
 */
export type BaselineChecklistOption = Readonly<{
  countryRequirementVersionId: string;
  label: string;
}>;
