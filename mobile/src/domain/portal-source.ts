// Строгие декодеры чтений кабинета: правила разбора общие с вебом и лежат в
// src/lib/portal/portal-decoders.ts (его же берёт веб-модуль src/lib/v3/portal-source.ts, у которого
// `import "server-only"`). Здесь остаются только сборки под приложение (`decode*`, `buildPortalOverview`)
// и прежние имена экспорта. Любое отклонение формы: `PortalDecodeError` без текста данных. Экран берёт
// строку ошибки из словаря i18n, ответ сервера не показывается.
import { ADMISSIONS_PIPELINE_STAGES } from "@web/lib/platform-admissions-pipeline-contract";
import {
  DOCUMENT_MIME_TYPES,
  DOCUMENT_REVIEW_DECISIONS,
  DOCUMENT_SLOT_STATUSES,
  PortalDecodeError,
  STUDENT_PORTAL_CASE_FILE_KINDS,
  STUDENT_PORTAL_DOCUMENT_ACTION_KINDS,
  UUID_PATTERN,
  normalizeStudentPortalCaseFile,
  normalizeStudentPortalDocument,
  normalizeStudentPortalNotification,
  normalizeStudentPortalOverview,
  normalizeStudentPortalPayment,
  rows,
  studentPortalTaskActions,
  type DocumentMimeType,
  type DocumentReviewDecision,
  type DocumentSlotStatus,
  type StudentPortalAction,
  type StudentPortalCaseFile,
  type StudentPortalCaseFileKind,
  type StudentPortalDocument,
  type StudentPortalDocumentAction,
  type StudentPortalDocumentActionKind,
  type StudentPortalEvoAction,
  type StudentPortalNotification,
  type StudentPortalOverview,
  type StudentPortalPayment,
  type StudentPortalPaymentAction,
} from "@web/lib/portal/portal-decoders";

export {
  DOCUMENT_MIME_TYPES,
  DOCUMENT_REVIEW_DECISIONS,
  DOCUMENT_SLOT_STATUSES,
  PortalDecodeError,
  STUDENT_PORTAL_CASE_FILE_KINDS,
  STUDENT_PORTAL_DOCUMENT_ACTION_KINDS,
  normalizeStudentPortalCaseFile,
  normalizeStudentPortalDocument,
  normalizeStudentPortalNotification,
  normalizeStudentPortalOverview,
  normalizeStudentPortalPayment,
  type DocumentMimeType,
  type DocumentReviewDecision,
  type DocumentSlotStatus,
  type StudentPortalAction,
  type StudentPortalCaseFile,
  type StudentPortalDocument,
  type StudentPortalDocumentAction,
  type StudentPortalDocumentActionKind,
  type StudentPortalEvoAction,
  type StudentPortalNotification,
  type StudentPortalOverview,
  type StudentPortalPayment,
  type StudentPortalPaymentAction,
};

/** Прежнее имя типа в приложении. */
export type CaseFileKind = StudentPortalCaseFileKind;
export const CASE_FILE_KINDS = STUDENT_PORTAL_CASE_FILE_KINDS;

function invalidShape(): never {
  throw new PortalDecodeError();
}

/** Ответ `student_portal_board_stage_v1` (357): колонка доски или `null` при любой иной форме — путь без уточнения. */
export function decodeBoardStage(data: unknown): string | null {
  const row: unknown = Array.isArray(data) && data.length === 1 ? data[0] : null;
  const value = row && typeof row === "object" ? (row as Record<string, unknown>).board_stage : null;
  return typeof value === "string" && (ADMISSIONS_PIPELINE_STAGES as readonly string[]).includes(value) ? value : null;
}

export function decodeDocuments(data: unknown): readonly StudentPortalDocument[] {
  return rows(data, normalizeStudentPortalDocument, (row) => row.documentSlotId);
}

export function decodeCaseFiles(data: unknown): readonly StudentPortalCaseFile[] {
  return rows(data, normalizeStudentPortalCaseFile, (row) => `${row.kind}:${row.fileId}`);
}

/**
 * `student_portal_case_directions_v1()` (миграция 373): страна каждого своего дела, по которой справка «Пример» берёт
 * свои образцы. Как у веба (`readStudentPortalCaseDirections`) это добавка, а не чек-лист, поэтому разбор мягкий:
 * не массив или строка не той формы пропускаются, а не роняют экран. Ключ - id дела в нижнем регистре, как у
 * `StudentPortalDocument.caseId`; значение - код направления (`CN`, `MY`, ...), какой он есть.
 */
export function decodeCaseDirections(data: unknown): ReadonlyMap<string, string> {
  const directions = new Map<string, string>();
  if (!Array.isArray(data)) return directions;
  for (const row of data as readonly unknown[]) {
    if (!row || typeof row !== "object") continue;
    const { student_case_id: caseId, direction } = row as Record<string, unknown>;
    if (typeof caseId !== "string" || !UUID_PATTERN.test(caseId) || typeof direction !== "string") continue;
    const code = direction.trim();
    if (code.length > 0) directions.set(caseId.toLowerCase(), code);
  }
  return directions;
}

/** Одна строка `student_portal_finance_v2()`. */

export function decodePayments(data: unknown): readonly StudentPortalPayment[] {
  return rows(data, normalizeStudentPortalPayment);
}

export function decodeNotifications(data: unknown): readonly StudentPortalNotification[] {
  return rows(data, normalizeStudentPortalNotification, (row) => row.notificationId);
}

/**
 * Обзор дела: ответ `student_portal_overview_v2` (0 или 1 строка), начисления и задачи студенту (`student_portal_tasks`).
 * Нет строки: `null` (дело без плана). Очередь действий как в вебе: остаток к оплате
 * (кроме отменённых и списанных) встаёт к действию с документом, самый ранний срок
 * первым, без срока в конце, при равенстве порядок сохраняется.
 */
export function buildPortalOverview(overviewData: unknown, paymentsData: unknown, tasksData: unknown): StudentPortalOverview | null {
  if (!Array.isArray(overviewData) || overviewData.length > 1) return invalidShape();
  const payments = decodePayments(paymentsData);
  if (overviewData.length === 0) return null;
  const overview = normalizeStudentPortalOverview(overviewData[0]);
  const choices: StudentPortalAction[] = [...overview.studentActions, ...studentPortalTaskActions(tasksData)];
  for (const payment of payments) {
    if (payment.outstandingMinor > 0 && !["cancelled", "waived"].includes(payment.status)) {
      choices.push(
        Object.freeze({
          kind: "payment" as const,
          label: payment.label,
          dueAt: payment.dueAt,
          amountMinor: payment.outstandingMinor,
          currency: payment.currency,
        }),
      );
    }
  }
  choices.sort((left, right) => {
    const leftDue = left.dueAt ? Date.parse(left.dueAt) : Infinity;
    const rightDue = right.dueAt ? Date.parse(right.dueAt) : Infinity;
    if (leftDue !== rightDue) return leftDue < rightDue ? -1 : 1;
    return 0;
  });
  const studentActions = Object.freeze(choices);
  return Object.freeze({ ...overview, studentAction: studentActions[0] ?? null, studentActions });
}
