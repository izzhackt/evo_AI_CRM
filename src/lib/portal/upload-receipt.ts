import { UPLOAD_MAX_BYTES, isUploadDocumentMimeType } from "./upload-limits.ts";

/**
 * Квитанция загрузки файла в слот чек-листа: ответ `201 {document:{...}}`.
 * Один разборщик для веба (`PortalDocumentControls`) и приложения
 * (`@web/lib/portal/upload-receipt`). Чистый модуль без `server-only`.
 *
 * Терпимое чтение (правило 3 CLAUDE.md): нужные ключи обязаны быть и пройти
 * проверку, лишние ключи ответа пропускаются. Иначе новое поле сервера
 * показало бы сохранённый файл как ошибку, и студент загрузил бы его снова.
 */
export type UploadReceipt = Readonly<{
  documentSlotId: string;
  documentVersionId: string;
  versionNumber: number;
  originalFilename: string;
}>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NIL_UUID = "00000000-0000-0000-0000-000000000000";

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function count(value: unknown, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= max;
}

/** Квитанция для своего слота или null, если ответ не подтверждает сохранение. */
export function parseUploadReceipt(value: unknown, expectedDocumentSlotId: string): UploadReceipt | null {
  const doc = record(record(value)?.document);
  if (
    !doc
    || doc.documentSlotId !== expectedDocumentSlotId
    || typeof doc.documentVersionId !== "string"
    || !UUID.test(doc.documentVersionId)
    || doc.documentVersionId.toLowerCase() === NIL_UUID
    || !count(doc.versionNumber, Number.MAX_SAFE_INTEGER)
    || typeof doc.originalFilename !== "string"
    || doc.originalFilename.length < 1
    || doc.originalFilename.length > 255
    || !isUploadDocumentMimeType(doc.declaredMimeType)
    || !count(doc.byteSize, UPLOAD_MAX_BYTES)
  ) return null;
  return {
    documentSlotId: expectedDocumentSlotId,
    documentVersionId: doc.documentVersionId,
    versionNumber: doc.versionNumber,
    originalFilename: doc.originalFilename,
  };
}
