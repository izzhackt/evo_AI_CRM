import "server-only";

import { randomUUID } from "node:crypto";

import { isStaffPreview } from "../platform-access.ts";
import { applyDownloadName } from "./download-file-name.ts";
import { BUCKET_ID, errorResponse, readValidatedUpload, scanOrRespond, uuid } from "./platform-case-agreement-storage-route-handlers.ts";
import { getPlatformSupabaseBackendConfig } from "./platform-supabase-backend-config.ts";
import { createPlatformSupabaseServiceClient } from "./platform-supabase-service-client.ts";
import { cleanReceiptFilename, sameOrigin } from "./student-payment-receipts-route-handlers.ts";

/**
 * Чеки «Отчёта продаж» (миграция 499): загрузка и открытие файла. Тот же путь, что у чеков дела: база под сессией сотрудника решает,
 * можно ли (`staff_sales_receipt_upload_target_v1`: менеджер отдела продаж; открыть — кто видит строку), PDF/JPEG/PNG до 25 МБ,
 * антивирус, служебный ключ только кладёт файл и пишет его строку; открытие — ссылка на 60 секунд.
 */

async function staff() {
  const { resolvePlatformActor } = await import("../platform-auth.ts");
  const actor = await resolvePlatformActor();
  if (actor.status !== "authenticated") return { status: "error" as const, response: errorResponse(actor.status === "anonymous" ? 401 : 503, "unavailable") };
  const { createSupabaseServerClient } = await import("../supabase/server.ts");
  return { status: "ok" as const, actor: actor.actor, client: await createSupabaseServerClient() };
}

const refusal = (error: { code?: string } | null) => (error?.code === "42501" ? errorResponse(403, "receipt_forbidden") : errorResponse(503, "receipt_unavailable"));
const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

/** POST /api/v3/sales-register-receipts/{recordId}?payment={доплата}; без `payment` — чек первой оплаты. */
export function createSalesReceiptUploadHandler() {
  return async function POST(request: Request, context: { params: Promise<{ recordId: string }> }): Promise<Response> {
    try {
      if (!sameOrigin(request)) return errorResponse(403, "receipt_forbidden");
      const session = await staff();
      if (session.status === "error") return session.response;
      // «Смотреть как» — только смотреть: чек от чужого лица не прикрепляется (как у команд записи).
      if (isStaffPreview(session.actor)) return errorResponse(403, "receipt_forbidden");
      const recordId = uuid((await context.params).recordId);
      const paymentRaw = new URL(request.url).searchParams.get("payment");
      const paymentId = paymentRaw === null ? null : uuid(paymentRaw);
      if (!recordId || (paymentRaw !== null && !paymentId)) return errorResponse(400, "invalid_request");
      const organizationId = session.actor.organizationId;
      const target = await session.client.schema("platform").rpc("staff_sales_receipt_upload_target_v1", {
        p_organization_id: organizationId, p_record_id: recordId, p_extra_payment_id: paymentId,
      });
      if (target.error) return refusal(target.error);
      const allowed = object(target.data);
      if (allowed?.organization_id !== organizationId || allowed.record_id !== recordId || allowed.extra_payment_id !== paymentId
        || allowed.membership_id !== session.actor.membershipId) return errorResponse(503, "receipt_unavailable");

      const upload = await readValidatedUpload(request);
      if (upload.status === "error") return upload.response;
      const scan = await scanOrRespond(upload.bytes, upload.sha256Hex);
      if (scan.status === "error") return scan.response;

      const service = createPlatformSupabaseServiceClient(getPlatformSupabaseBackendConfig());
      const objectName = `sales-receipts/${organizationId}/${recordId}/${randomUUID()}`;
      const stored = await service.storage.from(BUCKET_ID).upload(objectName, upload.bytes, { contentType: upload.declaredMimeType, upsert: false });
      if (stored.error) return errorResponse(503, "storage_unavailable");
      const saved = await service.schema("platform").rpc("record_sales_receipt_file_v1", {
        p_organization_id: organizationId, p_record_id: recordId, p_extra_payment_id: paymentId,
        p_uploaded_by_membership_id: session.actor.membershipId, p_original_filename: cleanReceiptFilename(upload.originalFilename),
        p_declared_mime_type: upload.declaredMimeType, p_byte_size: upload.bytes.byteLength, p_sha256_hex: upload.sha256Hex,
        p_storage_object_name: objectName, p_request_id: randomUUID(),
      });
      if (saved.error) {
        await service.storage.from(BUCKET_ID).remove([objectName]);
        return refusal(saved.error);
      }
      return Response.json(saved.data, { status: 201 });
    } catch {
      return errorResponse(503, "receipt_unavailable");
    }
  };
}

/** GET /api/v3/sales-register-receipts/{recordId}/{receiptId}/download */
export function createSalesReceiptDownloadHandler() {
  return async function GET(_request: Request, context: { params: Promise<{ recordId: string; receiptId: string }> }): Promise<Response> {
    try {
      const session = await staff();
      if (session.status === "error") return session.response;
      const params = await context.params;
      const recordId = uuid(params.recordId);
      const receiptId = uuid(params.receiptId);
      if (!recordId || !receiptId) return errorResponse(400, "invalid_request");
      const organizationId = session.actor.organizationId;
      const target = await session.client.schema("platform").rpc("staff_sales_receipt_download_target_v1", {
        p_organization_id: organizationId, p_record_id: recordId, p_receipt_id: receiptId,
      });
      if (target.error) return refusal(target.error);
      const file = object(target.data);
      const name = file?.storage_object_name;
      if (file?.receipt_id !== receiptId || typeof name !== "string" || !name.startsWith(`sales-receipts/${organizationId}/${recordId}/`)
        || typeof file.original_filename !== "string") return errorResponse(503, "receipt_unavailable");
      const service = createPlatformSupabaseServiceClient(getPlatformSupabaseBackendConfig());
      const signed = await service.storage.from(BUCKET_ID).createSignedUrl(name, 60, { download: true });
      if (signed.error) return errorResponse(503, "storage_signing_unavailable");
      return Response.redirect(applyDownloadName(signed.data.signedUrl, file.original_filename || true), 307);
    } catch {
      return errorResponse(503, "receipt_unavailable");
    }
  };
}
