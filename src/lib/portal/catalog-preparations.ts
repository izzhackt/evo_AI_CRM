import {
  PLATFORM_APPLICATION_STATUSES,
  isPlatformApplicationCountryCode,
  type PlatformApplicationDegree,
  type PlatformApplicationStatus,
} from "../platform-application-contract.ts";
import {
  UNIVERSITY_LEVELS,
  readUniversityContent,
  universityUuid,
  type UniversityContent,
  type UniversityLevel,
} from "../platform-university-catalog.ts";

// Выбор «вуз + программа» без набора (миграция 392, решение владельца 04.12.2026).
// Команды `student_select_catalog_program_v1` / `staff_select_catalog_program_v1`, чтения
// `student_catalog_preparations_v2` / `staff_case_catalog_preparations_v2`. Запись строгая, чтение терпимое
// (правило 3): нужные ключи обязательны и проверяются, лишние ключи ответа пропускаются.

/**
 * Страны, вузы которых база принимает в подготовку из каталога (`select_catalog_program`, 392); для остальных стран
 * продукта (Польша, Австрия, Германия) доступна только заявка вручную. Тест сверяет список с миграцией.
 */
export const CATALOG_PREPARATION_COUNTRIES: ReadonlySet<string> = new Set(["CN", "MY", "AE", "TR", "IT", "CZ"]);

/** Keep this intent unchanged until the server confirms the result. */
export type CatalogPreparationIntent = Readonly<{
  studentCaseId: string;
  institutionId: string;
  programId: string;
  publicationVersion: number;
  requestId: string;
}>;

export type CatalogPreparationBinding = Readonly<{
  applicationId: string;
  studentCaseId: string;
  institutionId: string;
  programId: string;
  publicationId: string;
  publicationVersion: number;
  catalogLevel: UniversityLevel;
  applicationDegree: PlatformApplicationDegree;
  selectedAt: string;
}>;

/** An immutable command receipt, not the application's current status. */
export type CatalogPreparationReceipt = CatalogPreparationBinding & Readonly<{ requestId: string }>;

export type CatalogPreparation = CatalogPreparationBinding & Readonly<{
  applicationStatus: PlatformApplicationStatus;
  applicationVersion: string;
  content: UniversityContent;
  /** «Набор» заявки (свободный текст куратора) или null — не заполнен; поле читается терпимо. */
  intakeLabel: string | null;
  /** Срок вуза заявки (YYYY-MM-DD) или null — не заполнен. */
  universityDeadlineOn: string | null;
}>;

export type CatalogPreparationFailure =
  | "invalid" | "forbidden" | "request_conflict" | "case_ineligible"
  | "stale_publication" | "program_unavailable" | "unsupported_country" | "unavailable";

export type CatalogPreparationActionResult =
  | Readonly<{ ok: true; receipt: CatalogPreparationReceipt }>
  | Readonly<{ ok: false; reason: CatalogPreparationFailure }>;

/** Unknown transport/provider failures remain uncertain; callers retain the exact intent. */
export function catalogPreparationFailure(error: Readonly<{ code?: string; message?: string }>): CatalogPreparationFailure {
  if (error.code === "42501") return "forbidden";
  if (error.code === "22023") {
    if (error.message === "catalog_preparation_request_conflict") return "request_conflict";
    if (error.message === "catalog_preparation_invalid_intent") return "invalid";
  }
  if (error.code === "PT409") {
    const reasons = ["case_ineligible", "stale_publication", "program_unavailable", "unsupported_country"] as const;
    for (const reason of reasons) {
      if (error.message === `catalog_preparation_${reason}`) return reason;
    }
  }
  return "unavailable";
}

const INTENT_KEYS = ["studentCaseId", "institutionId", "programId", "publicationVersion", "requestId"] as const;
const BINDING_KEYS = [
  "applicationId", "studentCaseId", "institutionId", "programId", "publicationId",
  "publicationVersion", "catalogLevel", "applicationDegree", "selectedAt",
] as const;
const POSTGRES_BIGINT_MAX = "9223372036854775807";
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/u;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

/** Строгая запись: намерение без лишних ключей. */
function exact(row: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(row).length === keys.length && keys.every((key) => Object.hasOwn(row, key));
}

const CALENDAR_DATE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/u;

/** Необязательное поле заявки: нет ключа или null — null; есть — проверяется; неверное — undefined (ошибка строки). */
function optionalIntakeLabel(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === "string" && value.length >= 1 && value.length <= 120 && value === value.trim()
    && !/[\u0000-\u001f\u007f]/u.test(value) ? value : undefined;
}
function optionalDeadline(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === "string" && CALENDAR_DATE.test(value) ? value : undefined;
}

/** Терпимое чтение ответа: нужные ключи есть, лишние пропускаются. */
function present(row: Record<string, unknown>, keys: readonly string[]): boolean {
  return keys.every((key) => Object.hasOwn(row, key));
}

function uuid(value: unknown): value is string {
  return typeof value === "string" && universityUuid(value) !== null && value === value.toLowerCase();
}

function publicationVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value)
    && value >= 1 && value <= 9007199254740990;
}

function programId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/u.test(value);
}

function applicationVersion(value: unknown): value is string {
  return typeof value === "string" && /^[1-9]\d{0,18}$/u.test(value)
    && (value.length < POSTGRES_BIGINT_MAX.length || value <= POSTGRES_BIGINT_MAX);
}

/** Explicit vocabulary adapter; the original catalog level remains available. */
export function catalogApplicationDegree(level: UniversityLevel): PlatformApplicationDegree {
  return level === "doctorate" ? "phd" : level;
}

/** Strict: a stored or submitted intent must have exactly these keys (an old intent with an intake is refused). */
export function parseCatalogPreparationIntent(value: unknown): CatalogPreparationIntent | null {
  const row = record(value);
  if (!row || !exact(row, INTENT_KEYS) || !uuid(row.studentCaseId) || !uuid(row.institutionId)
    || !programId(row.programId) || !publicationVersion(row.publicationVersion) || !uuid(row.requestId)) return null;
  return {
    studentCaseId: row.studentCaseId, institutionId: row.institutionId, programId: row.programId,
    publicationVersion: row.publicationVersion, requestId: row.requestId,
  };
}

function parseBinding(row: Record<string, unknown>): CatalogPreparationBinding | null {
  if (!present(row, BINDING_KEYS) || !uuid(row.applicationId) || !uuid(row.studentCaseId)
    || !uuid(row.institutionId) || !programId(row.programId) || !uuid(row.publicationId)
    || !publicationVersion(row.publicationVersion)
    || !UNIVERSITY_LEVELS.includes(row.catalogLevel as UniversityLevel)
    || row.applicationDegree !== catalogApplicationDegree(row.catalogLevel as UniversityLevel)
    || typeof row.selectedAt !== "string" || !TIMESTAMP.test(row.selectedAt)
    || !Number.isFinite(Date.parse(row.selectedAt))) return null;
  return {
    applicationId: row.applicationId, studentCaseId: row.studentCaseId, institutionId: row.institutionId,
    programId: row.programId, publicationId: row.publicationId, publicationVersion: row.publicationVersion,
    catalogLevel: row.catalogLevel as UniversityLevel,
    applicationDegree: row.applicationDegree as PlatformApplicationDegree, selectedAt: row.selectedAt,
  };
}

export function parseCatalogPreparationReceipt(value: unknown, intent: CatalogPreparationIntent): CatalogPreparationReceipt | null {
  const row = record(value);
  const binding = row ? parseBinding(row) : null;
  if (!row || !binding || row.requestId !== intent.requestId || binding.studentCaseId !== intent.studentCaseId
    || binding.institutionId !== intent.institutionId || binding.programId !== intent.programId) return null;
  // A new request for an already chosen programme returns its original publication version.
  return { ...binding, requestId: intent.requestId };
}

/** Fail as a whole on malformed, duplicate or wrong-case rows; never fake an empty list. */
export function parseCatalogPreparations(
  value: unknown,
  studentCaseId: string,
): readonly CatalogPreparation[] | null {
  if (!uuid(studentCaseId) || !Array.isArray(value)) return null;
  const result: CatalogPreparation[] = [];
  const applicationIds = new Set<string>();
  for (const item of value) {
    const row = record(item);
    const binding = row ? parseBinding(row) : null;
    if (!row || !binding || binding.studentCaseId !== studentCaseId || applicationIds.has(binding.applicationId)
      || !PLATFORM_APPLICATION_STATUSES.includes(row.applicationStatus as PlatformApplicationStatus)
      || !applicationVersion(row.applicationVersion)) return null;
    const content = readUniversityContent(row.content);
    if (!content || !isPlatformApplicationCountryCode(content.country)) return null;
    const program = content.programs.find((entry) => entry.id === binding.programId);
    if (!program || program.level !== binding.catalogLevel) return null;
    const intakeLabel = optionalIntakeLabel(row.intakeLabel);
    const universityDeadlineOn = optionalDeadline(row.universityDeadlineOn);
    if (intakeLabel === undefined || universityDeadlineOn === undefined) return null;
    applicationIds.add(binding.applicationId);
    result.push({
      ...binding, applicationStatus: row.applicationStatus as PlatformApplicationStatus,
      applicationVersion: row.applicationVersion as string, content, intakeLabel, universityDeadlineOn,
    });
  }
  return result;
}

/** The programme a choice names inside its own publication snapshot (always present after a successful parse). */
export function catalogPreparationProgram(item: Pick<CatalogPreparation, "content" | "programId">) {
  return item.content.programs.find((program) => program.id === item.programId) ?? null;
}

export function catalogPreparationRpcArgs(intent: CatalogPreparationIntent) {
  return {
    p_student_case_id: intent.studentCaseId,
    p_catalog_institution_id: intent.institutionId,
    p_program_id: intent.programId,
    p_publication_version: intent.publicationVersion,
    p_request_id: intent.requestId,
  };
}
