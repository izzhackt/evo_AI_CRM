import { parseSalesUuid } from "./platform-sales-register-contract.ts";

/**
 * «Изменить» у раздела сведений студента (миграция 458, просьба 23.12.2026): раздел «Других сведений дела» правится
 * целиком, одной записью. Анкету по полям правит прежняя проверка (160). Проверяет значения база; здесь форма запроса, разбор ответа и слова отказа.
 */
export type StudentInfoOption = Readonly<{ value: string; label: string }>;
export type StudentInfoField = Readonly<{
  key: string;
  label: string;
  /** Что записано сейчас, словами экрана; отправляется только то, что человек изменил. */
  value: string;
  kind?: "text" | "long" | "date" | "select";
  options?: readonly StudentInfoOption[];
  maxLength?: number;
  /** Пустым не бывает: варианта «Не выбрано» нет. */
  required?: boolean;
  /** Подсказка внутри пустого поля. */
  placeholder?: string;
}>;
/** Раздел, который правится одной формой. */
export type StudentInfoSections = Readonly<{
  caseId: string; revision: number; person: readonly StudentInfoField[]; study: readonly StudentInfoField[];
}>;
export type StudentInfoChanges = Readonly<Record<string, string | null>>;
export type StudentInfoSave = Readonly<{ caseId: string; requestId: string; revision: number; changes: StudentInfoChanges }>;

/** Сведения дела; список держит база (`private.student_info_fact_registry`, 458). Первые три хранятся в анкете (160). */
export const STUDENT_INFO_FACTS = {
  date_of_birth: "Дата рождения", nationality: "Гражданство", country_of_residence: "Страна проживания",
  communication_language: "Язык общения", decision_participants: "Участники решения", current_education_summary: "Текущее образование",
  academic_summary: "Академический профиль", language_summary: "Языковой профиль", budget_band: "Бюджет",
  target_country: "Целевая страна", target_degree: "Ступень", program_direction: "Направление", intake: "Интейк",
} as const;
export type StudentInfoFact = keyof typeof STUDENT_INFO_FACTS;

/** Подпись поля по его ключу: ключ из базы на экран не выходит. */
export function studentInfoLabel(key: unknown): string | null {
  return typeof key === "string" && Object.hasOwn(STUDENT_INFO_FACTS, key) ? STUDENT_INFO_FACTS[key as StudentInfoFact] : null;
}

export const STUDENT_INFO_REFUSALS = {
  invalid: "Проверьте значения и повторите.",
  forbidden: "Нет права менять эти данные.",
  stale: "Данные уже изменил кто-то другой. Закройте окно и откройте снова.",
  route_locked: "У этого дела закреплён маршрут поступления: страну, ступень, направление и интейк здесь не изменить.",
  unavailable: "Не удалось сохранить. Повторите ещё раз.",
} as const;
export type StudentInfoRefusal = keyof typeof STUDENT_INFO_REFUSALS;
/** `field` - ключ поля, которое не приняла база: его подписывает форма. */
export type StudentInfoResult =
  | Readonly<{ status: "saved"; revision: number }>
  | Readonly<{ status: StudentInfoRefusal; field?: string }>;

const MAX_VALUE = 4096;

export function parseStudentInfoSave(input: unknown): StudentInfoSave | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
  const { caseId, requestId, revision, changes } = input as Record<string, unknown>;
  const parsedCase = typeof caseId === "string" ? parseSalesUuid(caseId) : null;
  const parsedRequest = typeof requestId === "string" ? parseSalesUuid(requestId) : null;
  if (!parsedCase || !parsedRequest || !Number.isSafeInteger(revision) || (revision as number) < 0) return null;
  if (typeof changes !== "object" || changes === null || Array.isArray(changes)) return null;
  const entries = Object.entries(changes);
  if (entries.length === 0 || !entries.every(([key, value]) => studentInfoLabel(key) !== null
    && (value === null || (typeof value === "string" && [...value].length <= MAX_VALUE)))) return null;
  return { caseId: parsedCase, requestId: parsedRequest, revision: revision as number, changes: Object.fromEntries(entries) };
}

export function studentInfoErrorResult(error: Readonly<{ code?: string; message?: string; details?: string | null }>): StudentInfoResult {
  if (error.code === "42501") return { status: "forbidden" };
  if (error.code === "PT409") return { status: "stale" };
  if (error.message === "student_info_route_locked") return { status: "route_locked" };
  if (error.message === "student_info_value_invalid" && studentInfoLabel(error.details)) return { status: "invalid", field: error.details as string };
  return { status: error.code === "22023" ? "invalid" : "unavailable" };
}

/** Ответ базы принимается, только если он про это дело и этот запрос. */
export function decodeStudentInfoSaved(data: unknown, save: StudentInfoSave): StudentInfoResult {
  const row = data as { student_case_id?: unknown; request_id?: unknown; profile_revision?: unknown } | null;
  return row?.student_case_id === save.caseId && row.request_id === save.requestId && Number.isSafeInteger(row.profile_revision)
    ? { status: "saved", revision: row.profile_revision as number } : { status: "unavailable" };
}

/** Только изменённое: пустое поле - `null` (значение стирается). Пробелы по краям правкой не считаются. */
export function studentInfoChanges(fields: readonly StudentInfoField[], typed: (key: string) => string | null): StudentInfoChanges {
  const changes: Record<string, string | null> = {};
  for (const field of fields) {
    const value = typed(field.key);
    if (value !== null && value.trim() !== field.value.trim()) changes[field.key] = value.trim() || null;
  }
  return changes;
}
