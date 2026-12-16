// Чистая модель экрана «Документы»: проверка выбранного файла, подписи статусов,
// полоса чек-листа. Порт чистых частей src/components/portal/admission/presentation.ts
// и PortalDocumentControls.tsx (веб); без React и без нативных модулей.
import {
  DOCX_MIME_TYPE,
  UPLOAD_DOCUMENT_MIME_TYPES,
  UPLOAD_MAX_BYTES,
  type StudentDocumentMimeType,
} from "@web/lib/portal/upload-limits";
import type { PortalStrings } from "@web/lib/portal/i18n";

import type { StudentPortalDocument } from "@/domain/portal-source";

type AdmissionStrings = PortalStrings<"admission">;

/** Лимит маршрута загрузки (`MAX_FILE_BYTES` веба): 25 МБ. */
export const MAX_UPLOAD_BYTES = UPLOAD_MAX_BYTES;

export type PickSource = "file" | "photo" | "camera";

export type PickedFile = Readonly<{
  uri: string;
  name: string;
  /** Размер в байтах: его определяет слой выбора (File.size), а не ответ пикера. */
  size: number;
  mimeType: string | null;
  source: PickSource;
}>;

const EXTENSION_TYPES: Readonly<Record<string, StudentDocumentMimeType>> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  docx: DOCX_MIME_TYPE,
};

/**
 * Тип файла для загрузки или `null`, если его нет в `allowed` (HEIC, GIF, WebP и прочее). По умолчанию — PDF/JPEG/PNG
 * (чеки); документы студента передают `STUDENT_DOCUMENT_MIME_TYPES` (ещё Word .docx).
 */
export function resolveMimeType(
  file: Pick<PickedFile, "name" | "mimeType">,
  allowed: readonly StudentDocumentMimeType[] = UPLOAD_DOCUMENT_MIME_TYPES,
): StudentDocumentMimeType | null {
  const declared = file.mimeType?.toLowerCase().split(";")[0]?.trim() ?? "";
  const normalized = declared === "image/jpg" || declared === "image/pjpeg" ? "image/jpeg" : declared;
  if ((allowed as readonly string[]).includes(normalized)) return normalized as StudentDocumentMimeType;
  // Тип не назван или общий: смотрим на расширение. Названный чужой тип (image/heic) не перекрывается.
  if (normalized === "" || normalized === "application/octet-stream") {
    const byExtension = EXTENSION_TYPES[file.name.toLowerCase().split(".").pop() ?? ""];
    return byExtension && allowed.includes(byExtension) ? byExtension : null;
  }
  return null;
}

export type FileCheck = Readonly<{ ok: true; mimeType: StudentDocumentMimeType }> | Readonly<{ ok: false; reason: "type" | "size" | "empty" }>;

/** Проверка до отправки: тот же набор, что принимает сервер (`allowed`, 1 байт..25 МБ). */
export function checkPickedFile(file: PickedFile, allowed: readonly StudentDocumentMimeType[] = UPLOAD_DOCUMENT_MIME_TYPES): FileCheck {
  if (!Number.isFinite(file.size) || file.size <= 0) return { ok: false, reason: "empty" };
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, reason: "size" };
  const mimeType = resolveMimeType(file, allowed);
  return mimeType ? { ok: true, mimeType } : { ok: false, reason: "type" };
}

/** Сколько знаков и байтов UTF-8 остаётся от имени. Файловые системы телефона держат имя до 255 байт, а расширение дописывается позже. */
const MAX_NAME_CHARACTERS = 120;
const MAX_NAME_BYTES = 240;

function utf8Length(character: string): number {
  const code = character.codePointAt(0) ?? 0;
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
}

/**
 * Имя для локального файла: без путей и служебных знаков, с расширением по типу. Годится и серверу (`applicationDocumentFilename`
 * веба): без управляющих знаков (в том числе U+0080-U+009F) и без половинок суррогатных пар; пробелы по краям убираются до
 * обрезки, как раньше (расширение дописывается после, поэтому пробел перед ним имя не портит). Длина по знакам Юникода, а
 * не по парам UTF-16 (эмодзи на границе обрезки не разрезается), и не больше 240 байт UTF-8: файл с таким
 * именем кладётся в кэш (`new File(stage, имя)`), а имя из 100 иероглифов или 100 эмодзи в 255 байт файловой системы не влезало.
 */
export function safeFileName(name: string | null | undefined, mimeType: string | null | undefined): string {
  const characters = Array.from(
    (name ?? "")
      .replace(/[\u0000-\u001F\u007F-\u009F]/g, "")
      .replace(/[\\/:*?"<>|]+/g, "_")
      .replace(/^\.+/, "")
      .trim(),
  ).filter((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code < 0xd800 || code > 0xdfff;
  });
  const kept: string[] = [];
  let bytes = 0;
  for (const character of characters) {
    const size = utf8Length(character);
    if (kept.length >= MAX_NAME_CHARACTERS || bytes + size > MAX_NAME_BYTES) break;
    kept.push(character);
    bytes += size;
  }
  const cleaned = kept.join("");
  const base = cleaned.length > 0 ? cleaned : "document";
  const wanted = mimeType === "application/pdf" ? "pdf" : mimeType === "image/png" ? "png" : mimeType === "image/jpeg" ? "jpg"
    : mimeType === DOCX_MIME_TYPE ? "docx" : null;
  if (!wanted) return base;
  const extension = base.toLowerCase().split(".").pop() ?? "";
  const alreadyRight = base.includes(".") && (EXTENSION_TYPES[extension] ?? null) === mimeType;
  return alreadyRight ? base : `${base}.${wanted}`;
}

// ---- чек-лист ----------------------------------------------------------------

export type PortalTone = "neutral" | "info" | "ok" | "warn" | "danger";

export function documentStatusTone(status: StudentPortalDocument["status"]): PortalTone {
  switch (status) {
    case "approved":
      return "ok";
    case "correction_required":
      return "warn";
    case "rejected":
      return "danger";
    case "submitted":
      return "info";
    default:
      return "neutral";
  }
}

export type ChecklistIcon = "file" | "clock" | "check" | "alert";

export function documentChecklistIcon(status: StudentPortalDocument["status"]): ChecklistIcon {
  return status === "correction_required" || status === "rejected" ? "alert" : status === "submitted" ? "clock" : status === "approved" ? "check" : "file";
}

export function documentStatusLabel(status: StudentPortalDocument["status"], strings: AdmissionStrings): string {
  return strings[`docStatus.${status}`] ?? strings.statusUnavailable;
}

/** Решение EVO словом; не повторяет плашку статуса («Нужно исправить» дважды не пишем). */
export function documentReviewText(document: StudentPortalDocument, strings: AdmissionStrings): string | null {
  if (document.reviewDecision === null) return null;
  const label = strings[`reviewDecision.${document.reviewDecision}`] ?? null;
  if (label === null) return null;
  return label.toLocaleLowerCase() === documentStatusLabel(document.status, strings).toLocaleLowerCase() ? null : label;
}

export type ChecklistCount = Readonly<{ kind: "approved" | "submitted" | "correction" | "required"; label: string; count: number }>;

export function documentProgress(documents: readonly Pick<StudentPortalDocument, "status">[]) {
  return {
    approved: documents.filter((d) => d.status === "approved").length,
    inReview: documents.filter((d) => d.status === "submitted").length,
    corrections: documents.filter((d) => d.status === "correction_required" || d.status === "rejected").length,
    missing: documents.filter((d) => d.status === "required").length,
  };
}

/** Подписи полосы «Чеклист»: принято, на проверке, исправить, не загружено; нулевые опускаются. */
export function documentProgressCounts(documents: readonly Pick<StudentPortalDocument, "status">[], strings: AdmissionStrings): readonly ChecklistCount[] {
  const progress = documentProgress(documents);
  const all: readonly ChecklistCount[] = [
    { kind: "approved", label: strings.acceptedLabel, count: progress.approved },
    { kind: "submitted", label: strings["docStatus.submitted"], count: progress.inReview },
    { kind: "correction", label: strings["docStatus.correction_required"], count: progress.corrections },
    { kind: "required", label: strings["docStatus.required"], count: progress.missing },
  ];
  return all.filter((item) => item.count > 0);
}

/**
 * Процент отправленного для полосы загрузки. Нативный слой iOS отдаёт байты как BigInt
 * (Int64), поэтому счёт идёт через Number: смешение BigInt и числа в JS бросает исключение
 * (найдено живой загрузкой на симуляторе, 09.11.2026).
 */
export function progressPercent(bytesSent: number | bigint, totalBytes: number | bigint): number | null {
  const sent = Number(bytesSent);
  const total = Number(totalBytes);
  if (!Number.isFinite(sent) || !Number.isFinite(total) || total <= 0) return null;
  return Math.min(100, Math.max(0, (sent / total) * 100));
}
