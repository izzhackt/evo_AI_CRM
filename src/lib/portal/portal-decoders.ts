// Строгие декодеры чтений кабинета студента: один набор правил для веба и приложения.
// Веб (`src/lib/v3/portal-source.ts`, он server-only и держит RPC-чтения) и приложение
// (`mobile/src/domain/portal-source.ts`, оно берёт этот файл как `@web/lib/portal/portal-decoders`)
// разбирают одни и те же строки RPC этими функциями. Модуль чистый: ни server-only, ни next, ни DOM,
// только типы без зависимостей. Любое отклонение формы бросает `PortalDecodeError` без данных;
// веб превращает её в своё `StudentPortalSourceError`, приложение берёт как есть.
import {
  PLATFORM_OBLIGATION_CATEGORIES,
  PLATFORM_OBLIGATION_STATUSES,
  type PlatformObligationCategory,
  type PlatformObligationStatus,
} from "../platform-case-operations-contract.ts";
import { STUDENT_DOCUMENT_MIME_TYPES } from "./upload-limits.ts";

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIMESTAMPTZ_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|([+-])(\d{2}):(\d{2}))$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const REQUIREMENT_KEY_PATTERN = /^[a-z][a-z0-9_.-]*$/;
const NOTIFICATION_CODE_PATTERN = /^[a-z][a-z0-9_.-]*$/;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const MAX_POSTGRES_BIGINT = BigInt("9223372036854775807");

/** Типы файла в документах и файлах дела при чтении: PDF, JPEG, PNG и Word .docx. */
export const DOCUMENT_MIME_TYPES = STUDENT_DOCUMENT_MIME_TYPES;

export type DocumentMimeType = (typeof DOCUMENT_MIME_TYPES)[number];

export const STUDENT_PORTAL_DOCUMENT_ACTION_KINDS = [
  "upload_document",
  "replace_document",
] as const;

export type StudentPortalDocumentActionKind =
  (typeof STUDENT_PORTAL_DOCUMENT_ACTION_KINDS)[number];

const EVO_ACTION_STATUSES = [
  "open",
  "in_progress",
  "blocked",
] as const;

type EvoActionStatus =
  (typeof EVO_ACTION_STATUSES)[number];

export type StudentPortalDocumentAction = Readonly<{
  kind: StudentPortalDocumentActionKind;
  label: string;
  dueAt: string | null;
  documentSlotId: string;
}>;
export type StudentPortalPaymentAction = Readonly<{
  // Widened alongside StudentPortalPayment.dueAt (188_platform_case_agreement,
  // the one allowed portal null-tolerance exception) — a case-agreement
  // tranche can be undated. OverviewView.tsx already guards every dueAt
  // read behind `&& action.dueAt`, so this needed no further UI change.
  kind: "payment"; label: string; dueAt: string | null; amountMinor: number; currency: string;
}>;
/**
 * Задача, которую команда поставила студенту (`student_portal_tasks`, 110): в CRM у неё стоит «Показать студенту». Студент видит
 * название и срок; срок «на весь день» приходит концом этого дня по Бишкеку, поэтому в сам день задача ещё не просрочена.
 */
export type StudentPortalTaskAction = Readonly<{ kind: "task"; taskId: string; label: string; dueAt: string | null }>;
export type StudentPortalAction = StudentPortalDocumentAction | StudentPortalPaymentAction | StudentPortalTaskAction;

export type StudentPortalEvoAction = Readonly<{
  taskId: string;
  title: string;
  status: EvoActionStatus;
  dueAt: string | null;
  dueOn: string | null;
}>;

export type StudentPortalOverview = Readonly<{
  /** Canonical raw value; UI must map it through the single V3 wording module. */
  operationalStage: string;
  studentAction: StudentPortalAction | null;
  studentActions: readonly StudentPortalAction[];
  evoAction: StudentPortalEvoAction | null;
  curatorDisplayName: string | null;
  /**
   * Колонка доски своего дела (`student_portal_board_stage_v1`, 357): уточняет шаг пути среди шагов одного этапа.
   * Отдельное чтение; не прочитана или неизвестна — `null`, путь берёт первый шаг этапа, как раньше.
   */
  boardStage?: string | null;
}>;

export type StudentPortalDocument = Readonly<{
  caseId: string;
  documentSlotId: string;
  requirementKey: string | null;
  requirementLabel: string;
  instructions: string | null;
  status: DocumentSlotStatus;
  deadline: string | null;
  nextAction: string | null;
  documentVersionId: string | null;
  versionNo: string | null;
  originalFilename: string | null;
  declaredMimeType: DocumentMimeType | null;
  byteSize: number | null;
  submittedAt: string | null;
  reviewDecision: DocumentReviewDecision | null;
  reworkReason: string | null;
  reviewedAt: string | null;
}>;

export const STUDENT_PORTAL_CASE_FILE_KINDS = ["contract", "receipt", "pending_receipt"] as const;
export type StudentPortalCaseFileKind = (typeof STUDENT_PORTAL_CASE_FILE_KINDS)[number];
/** Собственный договор или чек студента (миграция 352): без суммы, события оплаты, сотрудника, хэша и имени объекта Storage. */
export type StudentPortalCaseFile = Readonly<{
  kind: StudentPortalCaseFileKind;
  fileId: string;
  originalFilename: string;
  declaredMimeType: DocumentMimeType;
  byteSize: number;
  addedAt: string;
}>;

export type StudentPortalPayment = Readonly<{
  label: string;
  category: PlatformObligationCategory;
  amountMinor: number;
  paidMinor: number;
  refundedMinor: number;
  outstandingMinor: number;
  currency: string;
  /**
   * The one allowed null-tolerance exception for the portal
   * (188_platform_case_agreement): a case-agreement tranche may have no due
   * date at all ("срок при необходимости"), and the same
   * platform.payment_obligations rows now feed this reader too. null means
   * undated, not unknown — no portal UX change beyond accepting it.
   */
  dueAt: string | null;
  status: PlatformObligationStatus;
  overdue: boolean;
  nextAction: string | null;
}>;

export type StudentPortalNotification = Readonly<{
  notificationId: string;
  category: string;
  eventCode: string;
  subjectLabel: string;
  detail: string | null;
  dueAt: string | null;
  createdAt: string;
  readAt: string | null;
}>;

/** Зеркало PLATFORM_DOCUMENT_SLOT_STATUSES / _REVIEW_DECISIONS (`platform-private-documents.ts` тянет серверный код, поэтому его здесь не берём; паритет держат tests/v3-student-portal-source.test.mjs и mobile/src/domain/__tests__/documents-source.test.ts). */
export const DOCUMENT_SLOT_STATUSES = ["required", "submitted", "approved", "correction_required", "rejected"] as const;
export const DOCUMENT_REVIEW_DECISIONS = ["approved", "correction_required", "rejected"] as const;
export type DocumentSlotStatus = (typeof DOCUMENT_SLOT_STATUSES)[number];
export type DocumentReviewDecision = (typeof DOCUMENT_REVIEW_DECISIONS)[number];

/** Ошибка формы данных. Текст фиксированный: данные в него не попадают. */
export class PortalDecodeError extends Error {
  constructor() {
    super("portal:decode");
    this.name = "PortalDecodeError";
  }
}

function invalidShape(): never {
  throw new PortalDecodeError();
}


export function exactRecord(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return invalidShape();
  }
  const record = value as Record<string, unknown>;
  const actual = Object.keys(record).sort();
  const expected = [...keys].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  ) {
    return invalidShape();
  }
  return record;
}

export function requiredUuid(value: unknown): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    return invalidShape();
  }
  const normalized = value.toLowerCase();
  return normalized === NIL_UUID ? invalidShape() : normalized;
}

function requiredText(value: unknown, maximum: number): string {
  if (
    typeof value !== "string" ||
    value.trim() !== value ||
    value.length < 1 ||
    value.length > maximum ||
    CONTROL_CHARACTER_PATTERN.test(value)
  ) {
    return invalidShape();
  }
  return value;
}

function optionalText(value: unknown, maximum: number): string | null {
  return value === null ? null : requiredText(value, maximum);
}

export function requiredTimestamp(value: unknown): string {
  if (typeof value !== "string") {
    return invalidShape();
  }

  const match = TIMESTAMPTZ_PATTERN.exec(value);
  const parsedTimestamp = Date.parse(value);
  if (!match || !Number.isFinite(parsedTimestamp)) return invalidShape();

  const [
    ,
    yearText,
    monthText,
    dayText,
    hourText,
    minuteText,
    secondText,
    fractionalSecond = "",
    offsetText,
    offsetSign,
    offsetHourText = "0",
    offsetMinuteText = "0",
  ] = match;
  requiredDate(`${yearText}-${monthText}-${dayText}`);

  const offsetHour = Number(offsetHourText);
  const offsetMinute = Number(offsetMinuteText);
  if (offsetHour > 23 || offsetMinute > 59) return invalidShape();

  const offsetDirection = offsetText === "Z" || offsetSign === "+" ? 1 : -1;
  const offsetMilliseconds = offsetDirection
    * ((offsetHour * 60) + offsetMinute)
    * 60_000;
  const localTimestamp = new Date(parsedTimestamp + offsetMilliseconds);
  const millisecond = Number(fractionalSecond.padEnd(3, "0").slice(0, 3));
  if (
    localTimestamp.getUTCFullYear() !== Number(yearText) ||
    localTimestamp.getUTCMonth() !== Number(monthText) - 1 ||
    localTimestamp.getUTCDate() !== Number(dayText) ||
    localTimestamp.getUTCHours() !== Number(hourText) ||
    localTimestamp.getUTCMinutes() !== Number(minuteText) ||
    localTimestamp.getUTCSeconds() !== Number(secondText) ||
    localTimestamp.getUTCMilliseconds() !== millisecond
  ) {
    return invalidShape();
  }

  return value;
}

function optionalTimestamp(value: unknown): string | null {
  return value === null ? null : requiredTimestamp(value);
}

function requiredDate(value: unknown): string {
  if (typeof value !== "string" || !ISO_DATE_PATTERN.test(value)) {
    return invalidShape();
  }
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return invalidShape();
  }
  return value;
}

function optionalDate(value: unknown): string | null {
  return value === null ? null : requiredDate(value);
}

function enumValue<const T extends readonly string[]>(
  value: unknown,
  allowed: T,
): T[number] {
  return typeof value === "string" && allowed.includes(value)
    ? (value as T[number])
    : invalidShape();
}

function nonNegativeSafeInteger(value: unknown): number {
  let numeric: bigint;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    numeric = BigInt(value);
  } else if (typeof value === "string" && /^(?:0|[1-9]\d*)$/.test(value)) {
    numeric = BigInt(value);
  } else {
    return invalidShape();
  }
  if (numeric > MAX_POSTGRES_BIGINT || numeric > BigInt(Number.MAX_SAFE_INTEGER)) {
    return invalidShape();
  }
  return Number(numeric);
}

function positiveSafeInteger(value: unknown): number {
  const numeric = nonNegativeSafeInteger(value);
  return numeric > 0 ? numeric : invalidShape();
}

function positiveBigintText(value: unknown): string {
  if (typeof value === "number") return String(positiveSafeInteger(value));
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) {
    return invalidShape();
  }
  return BigInt(value) <= MAX_POSTGRES_BIGINT ? value : invalidShape();
}

export function rows<T>(
  value: unknown,
  normalize: (row: unknown) => T,
  key?: (row: T) => string,
): readonly T[] {
  if (!Array.isArray(value)) return invalidShape();
  const seen = new Set<string>();
  return Object.freeze(value.map((raw) => {
    const row = normalize(raw);
    if (key) {
      const rowKey = key(row);
      if (seen.has(rowKey)) return invalidShape();
      seen.add(rowKey);
    }
    return row;
  }));
}

export function normalizeStudentPortalOverview(
  value: unknown,
): StudentPortalOverview {
  const row = exactRecord(value, [
    "operational_stage",
    "student_action_kind",
    "student_action_label",
    "student_action_due_at",
    "student_action_document_slot_id",
    "evo_action_task_id",
    "evo_action_title",
    "evo_action_status",
    "evo_action_due_at",
    "evo_action_due_on",
    "curator_display_name",
  ]);

  const studentActionKind = row.student_action_kind === null
    ? null
    : enumValue(row.student_action_kind, STUDENT_PORTAL_DOCUMENT_ACTION_KINDS);
  const studentActionLabel = optionalText(row.student_action_label, 500);
  const studentActionDueAt = optionalTimestamp(row.student_action_due_at);
  const studentActionDocumentSlotId = row.student_action_document_slot_id === null
    ? null
    : requiredUuid(row.student_action_document_slot_id);
  let studentAction: StudentPortalDocumentAction | null = null;
  if (studentActionKind === null) {
    if (
      studentActionLabel !== null ||
      studentActionDueAt !== null ||
      studentActionDocumentSlotId !== null
    ) return invalidShape();
  } else {
    if (studentActionLabel === null || studentActionDocumentSlotId === null) {
      return invalidShape();
    }
    studentAction = Object.freeze({
      kind: studentActionKind,
      label: studentActionLabel,
      dueAt: studentActionDueAt,
      documentSlotId: studentActionDocumentSlotId,
    });
  }

  const evoActionTaskId = row.evo_action_task_id === null
    ? null
    : requiredUuid(row.evo_action_task_id);
  const evoActionTitle = optionalText(row.evo_action_title, 1000);
  const evoActionStatus = row.evo_action_status === null
    ? null
    : enumValue(row.evo_action_status, EVO_ACTION_STATUSES);
  const evoActionDueAt = optionalTimestamp(row.evo_action_due_at);
  const evoActionDueOn = optionalDate(row.evo_action_due_on);
  let evoAction: StudentPortalEvoAction | null = null;
  if (evoActionTaskId === null) {
    if (
      evoActionTitle !== null ||
      evoActionStatus !== null ||
      evoActionDueAt !== null ||
      evoActionDueOn !== null
    ) return invalidShape();
  } else {
    if (
      evoActionTitle === null ||
      evoActionStatus === null ||
      (evoActionDueAt !== null && evoActionDueOn !== null)
    ) return invalidShape();
    evoAction = Object.freeze({
      taskId: evoActionTaskId,
      title: evoActionTitle,
      status: evoActionStatus,
      dueAt: evoActionDueAt,
      dueOn: evoActionDueOn,
    });
  }

  return Object.freeze({
    operationalStage: requiredText(row.operational_stage, 300),
    studentAction,
    studentActions: Object.freeze(studentAction ? [studentAction] : []),
    evoAction,
    curatorDisplayName: optionalText(row.curator_display_name, 200),
  });
}

const STUDENT_TASK_STATUSES = ["open", "in_progress", "blocked", "done", "cancelled"] as const;
/** Верхней границы у названия задачи в базе нет: длинное обрезается, а не роняет «Главную». */
const STUDENT_TASK_TITLE_MAX = 300;

/** Открытые задачи студенту в порядке базы (ближайший срок первым). Закрытые и отменённые не показываются. */
export function studentPortalTaskActions(value: unknown): readonly StudentPortalTaskAction[] {
  const decoded = rows(value, (raw) => {
    const row = exactRecord(raw, ["case_task_id", "case_id", "task_type", "title", "priority", "due_at", "due_on", "task_status", "updated_at"]);
    const status = enumValue(row.task_status, STUDENT_TASK_STATUSES);
    const dueAt = optionalTimestamp(row.due_at);
    const dueOn = optionalDate(row.due_on);
    if (typeof row.title !== "string" || row.title.trim() === "" || (dueAt !== null && dueOn !== null)) return invalidShape();
    return Object.freeze({
      open: status !== "done" && status !== "cancelled",
      action: Object.freeze({
        kind: "task" as const,
        taskId: requiredUuid(row.case_task_id),
        label: row.title.trim().slice(0, STUDENT_TASK_TITLE_MAX),
        dueAt: dueOn === null ? dueAt : `${dueOn}T23:59:59+06:00`,
      }),
    });
  }, (row) => row.action.taskId);
  return Object.freeze(decoded.filter((row) => row.open).map((row) => row.action));
}

/** Сколько дел показывает карточка «Что сделать сейчас»: первое кнопкой, следующие строками. */
export const HOME_CASE_ROWS = 3;

/**
 * Строки карточки «Что сделать сейчас» (сайт и приложение). Остаток уходит под «Ещё действий: N» со ссылкой на «Документы»,
 * где задач нет, поэтому задачи показываются все: иначе студент не нашёл бы четвёртую нигде.
 */
export function homeCaseRows(actions: readonly StudentPortalAction[]) {
  const rest = actions.slice(1);
  const next = rest.filter((action, index) => index < HOME_CASE_ROWS - 1 || action.kind === "task");
  return Object.freeze({ next: Object.freeze(next), remaining: rest.length - next.length });
}

export function normalizeStudentPortalDocument(
  value: unknown,
): StudentPortalDocument {
  const row = exactRecord(value, [
    "case_id",
    "document_slot_id",
    "requirement_key",
    "requirement_label",
    "instructions",
    "slot_status",
    "deadline",
    "next_action",
    "document_version_id",
    "version_no",
    "original_filename",
    "declared_mime_type",
    "byte_size",
    "submitted_at",
    "review_decision",
    "rework_reason",
    "reviewed_at",
  ]);
  const requirementKey = row.requirement_key === null
    ? null
    : requiredText(row.requirement_key, 160);
  if (requirementKey !== null && !REQUIREMENT_KEY_PATTERN.test(requirementKey)) {
    return invalidShape();
  }

  const documentVersionId = row.document_version_id === null
    ? null
    : requiredUuid(row.document_version_id);
  const reviewDecision = row.review_decision === null
    ? null
    : enumValue(row.review_decision, DOCUMENT_REVIEW_DECISIONS);
  const versionFields = [
    row.version_no,
    row.original_filename,
    row.declared_mime_type,
    row.byte_size,
    row.submitted_at,
  ];
  if (
    (documentVersionId === null && versionFields.some((field) => field !== null)) ||
    (documentVersionId !== null && versionFields.some((field) => field === null))
  ) {
    return invalidShape();
  }
  if (
    documentVersionId === null &&
    (reviewDecision !== null || row.rework_reason !== null || row.reviewed_at !== null)
  ) {
    return invalidShape();
  }
  if (
    (reviewDecision === null && (row.rework_reason !== null || row.reviewed_at !== null)) ||
    (reviewDecision !== null && row.reviewed_at === null)
  ) {
    return invalidShape();
  }
  if (
    (reviewDecision === "approved" && row.rework_reason !== null) ||
    ((reviewDecision === "correction_required" || reviewDecision === "rejected") &&
      row.rework_reason === null)
  ) {
    return invalidShape();
  }

  return Object.freeze({
    caseId: requiredUuid(row.case_id),
    documentSlotId: requiredUuid(row.document_slot_id),
    requirementKey,
    requirementLabel: requiredText(row.requirement_label, 300),
    instructions: optionalText(row.instructions, 5000),
    status: enumValue(row.slot_status, DOCUMENT_SLOT_STATUSES),
    deadline: optionalTimestamp(row.deadline),
    nextAction: optionalText(row.next_action, 1000),
    documentVersionId,
    versionNo: documentVersionId === null ? null : positiveBigintText(row.version_no),
    originalFilename: documentVersionId === null
      ? null
      : requiredText(row.original_filename, 255),
    declaredMimeType: documentVersionId === null
      ? null
      : enumValue(row.declared_mime_type, DOCUMENT_MIME_TYPES),
    byteSize: documentVersionId === null
      ? null
      : positiveSafeInteger(row.byte_size),
    submittedAt: documentVersionId === null
      ? null
      : requiredTimestamp(row.submitted_at),
    reviewDecision,
    reworkReason: optionalText(row.rework_reason, 2000),
    reviewedAt: optionalTimestamp(row.reviewed_at),
  });
}

export function normalizeStudentPortalCaseFile(value: unknown): StudentPortalCaseFile {
  const row = exactRecord(value, ["file_kind", "file_id", "original_filename", "declared_mime_type", "byte_size", "added_at"]);
  return Object.freeze({
    kind: enumValue(row.file_kind, STUDENT_PORTAL_CASE_FILE_KINDS),
    fileId: requiredUuid(row.file_id),
    originalFilename: requiredText(row.original_filename, 255),
    declaredMimeType: enumValue(row.declared_mime_type, DOCUMENT_MIME_TYPES),
    byteSize: positiveSafeInteger(row.byte_size),
    addedAt: requiredTimestamp(row.added_at),
  });
}

export function normalizeStudentPortalPayment(value: unknown): StudentPortalPayment {
  const row = exactRecord(value, [
    "obligation_label",
    "category",
    "amount_minor",
    "paid_minor",
    "refunded_minor",
    "outstanding_minor",
    "currency",
    "due_at",
    "derived_status",
    "overdue",
    "next_action",
  ]);
  const amountMinor = nonNegativeSafeInteger(row.amount_minor);
  const paidMinor = nonNegativeSafeInteger(row.paid_minor);
  const refundedMinor = nonNegativeSafeInteger(row.refunded_minor);
  const outstandingMinor = nonNegativeSafeInteger(row.outstanding_minor);
  const status = enumValue(row.derived_status, PLATFORM_OBLIGATION_STATUSES);
  if (
    amountMinor < 1 ||
    refundedMinor > paidMinor ||
    paidMinor - refundedMinor > amountMinor ||
    !Number.isSafeInteger(amountMinor - paidMinor + refundedMinor) ||
    outstandingMinor !== amountMinor - paidMinor + refundedMinor ||
    typeof row.overdue !== "boolean" ||
    row.overdue !== (status === "overdue") ||
    (status === "paid" ? outstandingMinor !== 0 : outstandingMinor === 0)
  ) {
    return invalidShape();
  }
  return Object.freeze({
    label: requiredText(row.obligation_label, 300),
    category: enumValue(row.category, PLATFORM_OBLIGATION_CATEGORIES),
    amountMinor,
    paidMinor,
    refundedMinor,
    outstandingMinor,
    currency: typeof row.currency === "string" && CURRENCY_PATTERN.test(row.currency)
      ? row.currency
      : invalidShape(),
    dueAt: optionalTimestamp(row.due_at),
    status,
    overdue: row.overdue,
    nextAction: optionalText(row.next_action, 1000),
  });
}

export function normalizeStudentPortalNotification(
  value: unknown,
): StudentPortalNotification {
  const row = exactRecord(value, [
    "notification_id",
    "category",
    "event_code",
    "subject_label",
    "detail",
    "due_at",
    "created_at",
    "read_at",
  ]);
  const category = requiredText(row.category, 160);
  const eventCode = requiredText(row.event_code, 160);
  if (
    !NOTIFICATION_CODE_PATTERN.test(category) ||
    !NOTIFICATION_CODE_PATTERN.test(eventCode)
  ) {
    return invalidShape();
  }
  return Object.freeze({
    notificationId: requiredUuid(row.notification_id),
    category,
    eventCode,
    subjectLabel: requiredText(row.subject_label, 300),
    detail: optionalText(row.detail, 2000),
    dueAt: optionalTimestamp(row.due_at),
    createdAt: requiredTimestamp(row.created_at),
    readAt: optionalTimestamp(row.read_at),
  });
}
