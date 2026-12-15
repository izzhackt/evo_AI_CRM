/**
 * Единственный источник размера и типов загружаемых файлов (PDF, JPEG, PNG до 25 МиБ; в документах студента ещё Word .docx).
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

/** Word (.docx). Старый .doc не принимается: у него нет проверяемой структуры, и в нём живут макросы. */
export const DOCX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * Типы документа студента (пункт чек-листа дела, документы заявки в портале и приложении): PDF, JPEG, PNG и Word .docx
 * (решение владельца 15.12.2026). Чеки, договоры, распознавание и пакет документов остаются на PDF/JPEG/PNG.
 */
export const STUDENT_DOCUMENT_MIME_TYPES = [...UPLOAD_DOCUMENT_MIME_TYPES, DOCX_MIME_TYPE] as const;

export type StudentDocumentMimeType = (typeof STUDENT_DOCUMENT_MIME_TYPES)[number];

/** `accept` для выбора документа студента: типы и расширение .docx (без него часть систем прячет Word-файлы). */
export const STUDENT_DOCUMENT_ACCEPT = [...STUDENT_DOCUMENT_MIME_TYPES, ".docx"].join(",");

/** Тот ли это тип документа студента. */
export function isStudentDocumentMimeType(value: unknown): value is StudentDocumentMimeType {
  return (STUDENT_DOCUMENT_MIME_TYPES as readonly string[]).includes(String(value));
}

/**
 * Тип документа студента для выбранного файла: названный браузером тип, а если он пустой или общий — по расширению .docx.
 * `null` — файл не принимается.
 */
export function studentDocumentMimeTypeOf(file: Readonly<{ name: string; type: string }>): StudentDocumentMimeType | null {
  const declared = file.type.toLowerCase().split(";")[0]?.trim() ?? "";
  if (isStudentDocumentMimeType(declared)) return declared;
  return (declared === "" || declared === "application/octet-stream") && /\.docx$/iu.test(file.name) ? DOCX_MIME_TYPE : null;
}

/**
 * Файл с точным типом для отправки: сервер сверяет тип части с содержимым. Часть систем не называет тип Word-файла
 * (пустой тип), тогда он берётся по расширению .docx. Неподходящий файл возвращается как есть — его отклонит проверка.
 */
export function studentDocumentFile(file: File): File {
  const type = studentDocumentMimeTypeOf(file);
  return type && type !== file.type ? new File([file], file.name, { type, lastModified: file.lastModified }) : file;
}

/** Тот ли это допустимый тип. Не строку (`null`, число) считает недопустимым, как раньше `String(value)`. */
export function isUploadDocumentMimeType(value: unknown): value is UploadDocumentMimeType {
  return (UPLOAD_DOCUMENT_MIME_TYPES as readonly string[]).includes(String(value));
}
