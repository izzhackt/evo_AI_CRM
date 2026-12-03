import { UPLOAD_MAX_BYTES, UPLOAD_MULTIPART_MAX_BYTES, UPLOAD_DOCUMENT_MIME_TYPES } from "../portal/upload-limits.ts";
import { decodeReceiptUploadTarget, decodeReceiptDownloadTarget, decodeContractDownloadTarget, receiptTargetErrorStatus } from "../payment-receipt-target.ts";
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createHash, randomUUID } from "node:crypto";

import {
  ClamdScanError,
  isClamdMalwareScanProof,
  scanBytesWithClamd,
} from "./clamd-malware-scanner.ts";
import { getPlatformSupabaseBackendConfig } from "./platform-supabase-backend-config.ts";
import { createPlatformSupabaseServiceClient } from "./platform-supabase-service-client.ts";
import { applyDownloadName, resolveDownloadName } from "./download-file-name.ts";

/**
 * Upload/download route handlers for the «Договор и оплата» block's contract
 * and receipt files (188_platform_case_agreement). Deliberately NOT built on
 * top of createPlatformDocumentUploadHandler/createPlatformDocumentDownloadHandler
 * (platform-document-storage-route-handlers.ts): that pipeline is hard-wired
 * to platform.document_slots (a slot reservation, a student-audience scan
 * lease, a preflight RPC, a Storage-reservation RPC — none of which exist for
 * these two new, simpler, staff-only tables) and its own authorization
 * factory hard-codes the `documents.write` fixed-role capability, which the
 * Sales role does not hold and must not need to hold here (this feature's
 * write door is the resource-scoped `case.update.append` check already
 * proven by `platform.staff_case_agreement_v1`'s `can_write` field — reused
 * below instead of inventing a second capability check). What IS reused
 * unchanged: the bucket, the 25MB/pdf/jpeg/png limits, sha256 hashing and the
 * ClamAV scan helpers (`scanBytesWithClamd`/`ClamdScanError`/
 * `isClamdMalwareScanProof`), and the service-role-gated metadata-RPC
 * finalize step — the same shape platform.record_document_version_metadata
 * uses.
 *
 * Deliberate simplification vs. the document pipeline (documented, not an
 * oversight): no resumable/TUS transport (25MB fits an ordinary upload), no
 * separate "reserve" RPC before the bytes land in Storage (the metadata RPC
 * is the only durable record, so a client that disconnects mid-upload simply
 * leaves an orphaned, unreferenced Storage object — acceptable for this
 * feature's lower risk profile: internal staff-only file access, not a
 * public or student-facing surface), and downloads use a direct
 * authorize-then-sign call instead of the document pipeline's persistent
 * grant/consume audit-trail RPC pair — same core security property (a
 * short-lived, authorization-checked signed URL), less ceremony.
 */

export const BUCKET_ID = "platform-documents";
const MAX_FILE_BYTES = UPLOAD_MAX_BYTES;
const ACCEPTED_MIME_TYPES = new Set<string>(UPLOAD_DOCUMENT_MIME_TYPES);
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function uuid(value: unknown): string | null {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) return null;
  const normalized = value.toLowerCase();
  return normalized === "00000000-0000-0000-0000-000000000000"
    ? null
    : normalized;
}

export function errorResponse(status: number, code: string): Response {
  return Response.json({ error: code }, { status });
}

/** Cheap magic-byte check — not exported by the document pipeline, so
 * re-derived here rather than trusting the client-declared MIME type alone. */
function matchesSignature(declaredMimeType: string, bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) return false;
  if (declaredMimeType === "application/pdf") {
    return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 &&
      bytes[3] === 0x46;
  }
  if (declaredMimeType === "image/jpeg") {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (declaredMimeType === "image/png") {
    return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e &&
      bytes[3] === 0x47;
  }
  return false;
}

export async function readValidatedUpload(
  request: Request,
): Promise<
  | Readonly<{
      status: "ok";
      form: FormData;
      bytes: Uint8Array;
      declaredMimeType: string;
      originalFilename: string;
      sha256Hex: string;
    }>
  | Readonly<{ status: "error"; response: Response }>
> {
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > UPLOAD_MULTIPART_MAX_BYTES) {
    return { status: "error", response: errorResponse(413, "file_too_large") };
  }
  const contentType = request.headers.get("content-type");
  if (!contentType?.startsWith("multipart/form-data")) {
    return { status: "error", response: errorResponse(415, "multipart_required") };
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return { status: "error", response: errorResponse(400, "invalid_multipart") };
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    return { status: "error", response: errorResponse(400, "invalid_upload") };
  }
  const declaredMimeType = file.type.toLowerCase();
  if (!ACCEPTED_MIME_TYPES.has(declaredMimeType)) {
    return { status: "error", response: errorResponse(415, "unsupported_mime_type") };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength < 1 || bytes.byteLength > MAX_FILE_BYTES) {
    return { status: "error", response: errorResponse(413, "file_too_large") };
  }
  if (!matchesSignature(declaredMimeType, bytes)) {
    return { status: "error", response: errorResponse(400, "file_signature_mismatch") };
  }
  const originalFilename = typeof file.name === "string" && file.name.trim() !== ""
    ? file.name.slice(0, 500)
    : "file";
  const sha256Hex = createHash("sha256").update(bytes).digest("hex");
  if (!SHA256_PATTERN.test(sha256Hex)) {
    return { status: "error", response: errorResponse(503, "storage_unavailable") };
  }
  return { status: "ok", form, bytes, declaredMimeType, originalFilename, sha256Hex };
}

export async function scanOrRespond(
  bytes: Uint8Array,
  expectedSha256Hex: string,
): Promise<Readonly<{ status: "ok" }> | Readonly<{ status: "error"; response: Response }>> {
  try {
    const proof = await scanBytesWithClamd(bytes);
    if (!isClamdMalwareScanProof(proof, expectedSha256Hex)) {
      return { status: "error", response: errorResponse(503, "malware_scan_unconfirmed") };
    }
    return { status: "ok" };
  } catch (error) {
    if (error instanceof ClamdScanError && error.code === "infected") {
      return { status: "error", response: errorResponse(422, "malware_detected") };
    }
    return { status: "error", response: errorResponse(503, "malware_scanner_unavailable") };
  }
}

async function resolveWritableCaseActor(organizationId: string, studentCaseId: string) {
  const { createSupabaseServerClient } = await import("../supabase/server.ts");
  const userClient = await createSupabaseServerClient();
  const { data, error } = await userClient.schema("platform").rpc(
    "staff_case_agreement_v1",
    { p_student_case_id: studentCaseId },
  );
  if (
    error || !data || typeof data !== "object" || Array.isArray(data) ||
    (data as Record<string, unknown>).organization_id !== organizationId ||
    (data as Record<string, unknown>).can_write !== true
  ) {
    return null;
  }
  return userClient;
}

export function createCaseContractFileUploadHandler() {
  return async function POST(
    request: Request,
    context: { params: Promise<{ studentCaseId: string }> },
  ): Promise<Response> {
    const { resolvePlatformActor } = await import("../platform-auth.ts");
    const actorResult = await resolvePlatformActor();
    if (actorResult.status !== "authenticated") {
      return errorResponse(actorResult.status === "anonymous" ? 401 : 503, "unavailable");
    }
    const studentCaseId = uuid((await context.params).studentCaseId);
    if (!studentCaseId) return errorResponse(400, "invalid_student_case");
    if (!await resolveWritableCaseActor(actorResult.actor.organizationId, studentCaseId)) {
      return errorResponse(403, "case_agreement_forbidden");
    }

    const upload = await readValidatedUpload(request);
    if (upload.status === "error") return upload.response;
    const scan = await scanOrRespond(upload.bytes, upload.sha256Hex);
    if (scan.status === "error") return scan.response;

    const objectName =
      `case-contracts/${actorResult.actor.organizationId}/${studentCaseId}/${randomUUID()}`;
    const serviceClient = createPlatformSupabaseServiceClient(
      getPlatformSupabaseBackendConfig(),
    );
    const uploadResponse = await serviceClient.storage.from(BUCKET_ID).upload(
      objectName,
      upload.bytes,
      { contentType: upload.declaredMimeType, upsert: false },
    );
    if (uploadResponse.error) return errorResponse(503, "storage_unavailable");

    const metadataResponse = await serviceClient.schema("platform").rpc(
      "record_case_contract_file_metadata",
      {
        p_organization_id: actorResult.actor.organizationId,
        p_student_case_id: studentCaseId,
        p_uploaded_by_membership_id: actorResult.actor.membershipId,
        p_original_filename: upload.originalFilename,
        p_declared_mime_type: upload.declaredMimeType,
        p_byte_size: upload.bytes.byteLength,
        p_sha256_hex: upload.sha256Hex,
        p_storage_object_name: objectName,
        p_request_id: randomUUID(),
      },
    );
    if (metadataResponse.error) {
      await serviceClient.storage.from(BUCKET_ID).remove([objectName]);
      return errorResponse(503, "storage_unavailable");
    }
    return Response.json(metadataResponse.data, { status: 201 });
  };
}

export function createPaymentReceiptFileUploadHandler() {
  return async function POST(
    request: Request,
    context: { params: Promise<{ paymentEventId: string }> },
  ): Promise<Response> {
    try {
    const { resolvePlatformActor } = await import("../platform-auth.ts");
    const actorResult = await resolvePlatformActor();
    if (actorResult.status !== "authenticated") {
      return errorResponse(actorResult.status === "anonymous" ? 401 : 503, "unavailable");
    }
    const paymentEventId = uuid((await context.params).paymentEventId);
    if (!paymentEventId) return errorResponse(400, "invalid_payment_event");

    const serviceClient = createPlatformSupabaseServiceClient(
      getPlatformSupabaseBackendConfig(),
    );
    const { createSupabaseServerClient } = await import("../supabase/server.ts");
    const userClient = await createSupabaseServerClient();
    const targetResponse = await userClient.schema("platform").rpc(
      "staff_payment_receipt_upload_target_v1", { p_payment_event_id: paymentEventId },
    );
    if (targetResponse.error) return errorResponse(receiptTargetErrorStatus(targetResponse.error),
      targetResponse.error.code === "42501" ? "case_agreement_forbidden" : "receipt_target_unavailable");
    const target = decodeReceiptUploadTarget(targetResponse.data, actorResult.actor.organizationId, paymentEventId);
    if (!target) return errorResponse(503, "receipt_target_unavailable");
    const studentCaseId = target.studentCaseId;

    const upload = await readValidatedUpload(request);
    if (upload.status === "error") return upload.response;
    const scan = await scanOrRespond(upload.bytes, upload.sha256Hex);
    if (scan.status === "error") return scan.response;

    const objectName =
      `payment-receipts/${actorResult.actor.organizationId}/${studentCaseId}/${randomUUID()}`;
    const uploadResponse = await serviceClient.storage.from(BUCKET_ID).upload(
      objectName,
      upload.bytes,
      { contentType: upload.declaredMimeType, upsert: false },
    );
    if (uploadResponse.error) return errorResponse(503, "storage_unavailable");

    const metadataResponse = await serviceClient.schema("platform").rpc(
      "record_payment_receipt_file_metadata",
      {
        p_organization_id: actorResult.actor.organizationId,
        p_payment_event_id: paymentEventId,
        p_uploaded_by_membership_id: actorResult.actor.membershipId,
        p_original_filename: upload.originalFilename,
        p_declared_mime_type: upload.declaredMimeType,
        p_byte_size: upload.bytes.byteLength,
        p_sha256_hex: upload.sha256Hex,
        p_storage_object_name: objectName,
        p_request_id: randomUUID(),
      },
    );
    if (metadataResponse.error) {
      await serviceClient.storage.from(BUCKET_ID).remove([objectName]);
      return errorResponse(receiptTargetErrorStatus(metadataResponse.error),
        metadataResponse.error.code === "42501" ? "case_agreement_forbidden" : "storage_unavailable");
    }
    return Response.json(metadataResponse.data, { status: 201 });
    } catch {
      return errorResponse(503, "receipt_unavailable");
    }
  };
}

export function createCaseContractFileDownloadHandler() {
  return async function GET(
    _request: Request,
    context: { params: Promise<{ studentCaseId: string; fileId: string }> },
  ): Promise<Response> {
    try {
    const { resolvePlatformActor } = await import("../platform-auth.ts");
    const actorResult = await resolvePlatformActor();
    if (actorResult.status !== "authenticated") {
      return errorResponse(actorResult.status === "anonymous" ? 401 : 503, "unavailable");
    }
    const params = await context.params;
    const studentCaseId = uuid(params.studentCaseId);
    const fileId = uuid(params.fileId);
    if (!studentCaseId || !fileId) return errorResponse(400, "invalid_request");
    const { createSupabaseServerClient } = await import("../supabase/server.ts");
    const userClient = await createSupabaseServerClient();
    const targetResponse = await userClient.schema("platform").rpc(
      "staff_case_contract_file_download_target_v1", { p_student_case_id: studentCaseId, p_file_id: fileId },
    );
    if (targetResponse.error) return errorResponse(receiptTargetErrorStatus(targetResponse.error),
      targetResponse.error.code === "42501" ? "case_agreement_forbidden" : "contract_target_unavailable");
    const target = decodeContractDownloadTarget(targetResponse.data, actorResult.actor.organizationId, studentCaseId, fileId);
    if (!target) return errorResponse(503, "contract_target_unavailable");
    const downloadName = await resolveDownloadName(userClient, "staff_case_file_download_name_v1",
      { p_file_kind: "contract", p_file_id: fileId, p_student_case_id: studentCaseId });
    const serviceClient = createPlatformSupabaseServiceClient(getPlatformSupabaseBackendConfig());
    const signedResponse = await serviceClient.storage.from(BUCKET_ID).createSignedUrl(target.storageObjectName, 60, { download: true });
    if (signedResponse.error) return errorResponse(503, "storage_signing_unavailable");
    return Response.redirect(applyDownloadName(signedResponse.data.signedUrl, downloadName), 307);
    } catch {
      return errorResponse(503, "contract_unavailable");
    }
  };
}

export function createPaymentReceiptFileDownloadHandler() {
  return async function GET(
    _request: Request,
    context: { params: Promise<{ studentCaseId: string; fileId: string }> },
  ): Promise<Response> {
    try {
    const { resolvePlatformActor } = await import("../platform-auth.ts");
    const actorResult = await resolvePlatformActor();
    if (actorResult.status !== "authenticated") {
      return errorResponse(actorResult.status === "anonymous" ? 401 : 503, "unavailable");
    }
    const params = await context.params;
    const studentCaseId = uuid(params.studentCaseId);
    const fileId = uuid(params.fileId);
    if (!studentCaseId || !fileId) return errorResponse(400, "invalid_request");
    const { createSupabaseServerClient } = await import("../supabase/server.ts");
    const userClient = await createSupabaseServerClient();
    const targetResponse = await userClient.schema("platform").rpc(
      "staff_payment_receipt_download_target_v1", { p_student_case_id: studentCaseId, p_file_id: fileId },
    );
    if (targetResponse.error) return errorResponse(receiptTargetErrorStatus(targetResponse.error),
      targetResponse.error.code === "42501" ? "case_agreement_forbidden" : "receipt_target_unavailable");
    const target = decodeReceiptDownloadTarget(targetResponse.data, actorResult.actor.organizationId, studentCaseId, fileId);
    if (!target) return errorResponse(503, "receipt_target_unavailable");
    const downloadName = await resolveDownloadName(userClient, "staff_case_file_download_name_v1",
      { p_file_kind: "receipt", p_file_id: fileId, p_student_case_id: studentCaseId });
    const serviceClient = createPlatformSupabaseServiceClient(getPlatformSupabaseBackendConfig());
    const signedResponse = await serviceClient.storage.from(BUCKET_ID).createSignedUrl(target.storageObjectName, 60, { download: true });
    if (signedResponse.error) return errorResponse(503, "storage_signing_unavailable");
    return Response.redirect(applyDownloadName(signedResponse.data.signedUrl, downloadName), 307);
    } catch {
      return errorResponse(503, "receipt_unavailable");
    }
  };
}

const STUDENT_CASE_FILE_KINDS = new Set(["contract", "receipt", "pending_receipt", "student_receipt", "payment_details_qr"]);

/**
 * Студент скачивает СВОЙ договор или чек (миграция 352), только чтение. Как у сотрудников выше: команда базы под сессией студента
 * проверяет, что файл его дела, и отдаёт имя объекта; служебный ключ только подписывает короткую ссылку. Чужой или несуществующий файл,
 * не-студент и закрытый кабинет - одинаковый отказ 403, без подсказки, что именно не так.
 */
export type StudentPortalCaseFileDownloadDependencies = Readonly<{
  /** Bearer: те же проверка токена и права студента, что у маршрутов скачивания документов (PORT-8a). */
  resolveBearerActor: (accessToken: string) => Promise<{ status: string; reason?: string }>;
  createBearerClient: (accessToken: string) => Promise<SupabaseClient> | SupabaseClient;
  createServiceClient: () => SupabaseClient;
}>;

export function createStudentPortalCaseFileDownloadHandler(
  overrides?: Partial<StudentPortalCaseFileDownloadDependencies>,
) {
  return async function GET(
    request: Request,
    context: { params: Promise<{ fileKind: string; fileId: string }> },
  ): Promise<Response> {
    try {
      // Приложение (Expo): заголовок Authorization всегда выбирает Bearer, куки тогда не читаются (как PORT-8a).
      const { studentPortalDocumentRouteTransport } = await import("./platform-document-storage-route-handlers.ts");
      const transport = studentPortalDocumentRouteTransport(request);
      if (transport.transport === "invalid_bearer") return errorResponse(401, "unauthorized");
      let userClient: SupabaseClient;
      if (transport.transport === "bearer") {
        const resolveBearerActor: StudentPortalCaseFileDownloadDependencies["resolveBearerActor"] = overrides?.resolveBearerActor ?? (async (token: string) => {
          const { resolveStudentPortalBearerActor } = await import("../student-portal-auth.ts");
          return resolveStudentPortalBearerActor(token);
        });
        const bearerActor = await resolveBearerActor(transport.accessToken);
        if (bearerActor.status !== "authenticated") {
          if (bearerActor.reason === "student_authority_unavailable") return errorResponse(503, "unavailable");
          return bearerActor.reason === "student_authority_invalid" ? errorResponse(403, "unavailable") : errorResponse(401, "unauthorized");
        }
      } else {
        // Браузер студента: сессия студента (как у маршрутов документов кабинета). Прежняя проверка входа сотрудника студенту
        // отвечала «недоступно» (503), и «Открыть чек» в кабинете не работал; здесь проверка студента, право на файл решает база.
        const { resolveStudentPortalActor } = await import("../student-portal-auth.ts");
        const actorResult = await resolveStudentPortalActor();
        if (actorResult.status !== "authenticated") {
          if (actorResult.status === "anonymous") return errorResponse(401, "unavailable");
          return actorResult.reason === "student_authority_unavailable" ? errorResponse(503, "unavailable") : errorResponse(403, "unavailable");
        }
      }
      const params = await context.params;
      const fileId = uuid(params.fileId);
      if (!fileId || !STUDENT_CASE_FILE_KINDS.has(params.fileKind)) return errorResponse(400, "invalid_request");
      if (transport.transport === "bearer") {
        userClient = await (overrides?.createBearerClient ?? (async (token: string) => {
          const { createSupabaseBearerServerClient } = await import("../supabase/server.ts");
          return createSupabaseBearerServerClient(token);
        }))(transport.accessToken);
      } else {
        const { createSupabaseServerClient } = await import("../supabase/server.ts");
        userClient = await createSupabaseServerClient();
      }
      const targetResponse = await userClient.schema("platform").rpc(
        "student_portal_case_file_target_v1", { p_file_kind: params.fileKind, p_file_id: fileId },
      );
      if (targetResponse.error) {
        return errorResponse(targetResponse.error.code === "42501" || targetResponse.error.code === "22023" ? 403 : 503, "case_file_unavailable");
      }
      const target = targetResponse.data;
      if (typeof target !== "object" || target === null || Array.isArray(target)
        || (target as Record<string, unknown>).file_id !== fileId
        || (target as Record<string, unknown>).file_kind !== params.fileKind
        || typeof (target as Record<string, unknown>).storage_object_name !== "string"
        || (target as Record<string, string>).storage_object_name.length < 1) {
        return errorResponse(503, "case_file_unavailable");
      }
      const downloadName = await resolveDownloadName(userClient, "student_portal_case_file_download_name_v1",
        { p_file_kind: params.fileKind, p_file_id: fileId });
      const serviceClient = (overrides?.createServiceClient ?? (() => createPlatformSupabaseServiceClient(getPlatformSupabaseBackendConfig())))();
      const signedResponse = await serviceClient.storage.from(BUCKET_ID)
        .createSignedUrl((target as Record<string, string>).storage_object_name, 60, { download: true });
      if (signedResponse.error) return errorResponse(503, "storage_signing_unavailable");
      return new Response(null, { status: 307, headers: { "Cache-Control": "no-store", Location: applyDownloadName(signedResponse.data.signedUrl, downloadName) } });
    } catch {
      return errorResponse(503, "case_file_unavailable");
    }
  };
}
