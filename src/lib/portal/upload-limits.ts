/**
 * Единственный источник размера и типов загружаемых файлов (PDF, JPEG, PNG до 25 МиБ).
 * Чистый модуль без `server-only` и Node API: его берут веб (клиент и сервер) и приложение (`@web/lib/portal/upload-limits`).
 * Те же числа живут в SQL (последние определения функций и bucket'ов), в `supabase/config.toml` и на краю (Caddy):
 * их сверяет `tests/upload-limits-single-source.test.mjs`. Менять число — здесь, в новой миграции и в config.toml разом.
 */

/** 25 МиБ: предел одного файла документа, чека, договора, вложения, файла ИИ-агента. */
export const UPLOAD_MAX_BYTES = 25 * 1024 * 1024;

/** Запас на служебные части multipart-тела поверх самого файла. */
export const UPLOAD_MULTIPART_OVERHEAD_BYTES = 1024 * 1024;

/** Предел всего multipart-запроса с одним файлом. */
export const UPLOAD_MULTIPART_MAX_BYTES = UPLOAD_MAX_BYTES + UPLOAD_MULTIPART_OVERHEAD_BYTES;

/** Допустимые типы документа студента, чека, договора: PDF, JPEG, PNG (порядок важен для сверки с SQL и config.toml). */
export const UPLOAD_DOCUMENT_MIME_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;

export type UploadDocumentMimeType = (typeof UPLOAD_DOCUMENT_MIME_TYPES)[number];

/** Значение `accept` для `<input type="file">` с теми же типами. */
export const UPLOAD_DOCUMENT_ACCEPT = UPLOAD_DOCUMENT_MIME_TYPES.join(",");

/** Тот ли это допустимый тип. Не строку (`null`, число) считает недопустимым, как раньше `String(value)`. */
export function isUploadDocumentMimeType(value: unknown): value is UploadDocumentMimeType {
  return (UPLOAD_DOCUMENT_MIME_TYPES as readonly string[]).includes(String(value));
}
