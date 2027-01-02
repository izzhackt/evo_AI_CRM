/**
 * Курсы китайского с записью (задача 31.12.2026, миграция «platform_chinese_courses»). Клиент-безопасный модуль: его
 * читают веб и приложение (`@web/lib/portal/chinese-course`). Кому виден раздел, решает то же правило, что и урок
 * (`chineseLessonAvailableFor`); границу держит база (42501).
 *
 * Чтение терпимое (лишние ключи пропускаются, курс незнакомой формы не прячет остальные), запись строгая (пределы —
 * CHECK и RPC миграции).
 */
import { chineseLessonUuid } from "./chinese-lesson.ts";

/** Уровни HSK. Пределы записи — CHECK миграции. */
export const CHINESE_COURSE_LEVELS = ["hsk1", "hsk2", "hsk3", "hsk4", "hsk5", "hsk6"] as const;
export type ChineseCourseLevel = (typeof CHINESE_COURSE_LEVELS)[number];
export const chineseCourseLevelLabel = (level: ChineseCourseLevel): string => `HSK ${level.slice(3)}`;

export const CHINESE_COURSE_TITLE_LIMIT = 80;
export const CHINESE_COURSE_FOR_WHOM_LIMIT = 200;
export const CHINESE_COURSE_SCHEDULE_LIMIT = 120;
export const CHINESE_COURSE_SEATS_LIMIT = 500;
export const CHINESE_COURSE_STEPS_LIMIT = 20;
export const CHINESE_COURSE_STEP_LIMIT = 120;

export type ChineseCourse = Readonly<{
  id: string;
  title: string;
  level: ChineseCourseLevel;
  forWhom: string | null;
  schedule: string | null;
  seats: number | null;
  program: readonly string[];
  /** Набор открыт. Закрытый курс студент видит, только если уже записан. */
  open: boolean;
  signedUp: boolean;
}>;

export type ChineseCourseList = Readonly<{ audience: "prospect" | "client"; courses: readonly ChineseCourse[] }>;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

const line = (value: unknown, limit: number): string | null =>
  typeof value === "string" && value.trim() !== "" && value.length <= limit ? value : null;

function optionalLine(value: unknown, limit: number): string | null | undefined {
  if (value === null || value === undefined) return null;
  return line(value, limit) ?? undefined;
}

/** Один курс; `null` — форма не разобралась (такой курс пропускается). */
function parseCourse(value: unknown): Omit<ChineseCourse, "signedUp"> | null {
  const row = record(value);
  const id = row ? chineseLessonUuid(row.id) : null;
  const title = row ? line(row.title, CHINESE_COURSE_TITLE_LIMIT) : null;
  if (row === null || id === null || title === null || !CHINESE_COURSE_LEVELS.includes(row.level as ChineseCourseLevel)) return null;
  const forWhom = optionalLine(row.forWhom, CHINESE_COURSE_FOR_WHOM_LIMIT);
  const schedule = optionalLine(row.schedule, CHINESE_COURSE_SCHEDULE_LIMIT);
  const seats = row.seats === null || row.seats === undefined ? null : row.seats;
  if (forWhom === undefined || schedule === undefined || typeof row.open !== "boolean"
    || (seats !== null && !(Number.isInteger(seats) && (seats as number) >= 1 && (seats as number) <= CHINESE_COURSE_SEATS_LIMIT))) return null;
  const program = Array.isArray(row.program)
    ? row.program.flatMap((step) => line(step, CHINESE_COURSE_STEP_LIMIT) ?? []).slice(0, CHINESE_COURSE_STEPS_LIMIT)
    : [];
  return { id, title, level: row.level as ChineseCourseLevel, forWhom, schedule, seats: seats as number | null, program, open: row.open };
}

/** Ответ `portal_chinese_courses_v1` и обеих записывающих RPC. Неполная форма ответа — `null` (честная ошибка). */
export function parseChineseCourseList(value: unknown): ChineseCourseList | null {
  const row = record(value);
  if (row === null || (row.audience !== "prospect" && row.audience !== "client") || !Array.isArray(row.courses)) return null;
  const courses = row.courses.flatMap((entry): ChineseCourse[] => {
    const course = parseCourse(entry);
    const signedUp = record(entry)?.signedUp;
    return course !== null && typeof signedUp === "boolean" ? [{ ...course, signedUp }] : [];
  });
  return { audience: row.audience, courses };
}

export type ChineseCourseActionResult =
  | Readonly<{ ok: true; list: ChineseCourseList }>
  /** `closed`: набор закрыли, пока карточка была открыта; `list` — свежее чтение (или `null`, если его не вышло). */
  | Readonly<{ ok: false; reason: "closed"; list: ChineseCourseList | null }>
  | Readonly<{ ok: false; reason: "unavailable" }>;

// ---------------------------------------------------------------------------
// CRM
// ---------------------------------------------------------------------------

export type ChineseCourseStaffSignup = Readonly<{
  name: string;
  isClient: boolean;
  leadId: string | null;
  caseId: string | null;
  /** Лид этой записи уже не в работе (продажа или отказ): в воронке и «Заявках» его не видно. */
  leadClosed: boolean;
  signedUpAt: string;
}>;

export type ChineseStaffCourse = Omit<ChineseCourse, "signedUp"> & Readonly<{
  signups: Readonly<{ count: number; items: readonly ChineseCourseStaffSignup[] }>;
}>;

function parseSignups(value: unknown): ChineseStaffCourse["signups"] | null {
  const row = record(value);
  if (row === null || typeof row.count !== "number" || !Number.isInteger(row.count) || row.count < 0 || !Array.isArray(row.items)) return null;
  const items: ChineseCourseStaffSignup[] = [];
  for (const entry of row.items) {
    const item = record(entry);
    if (item === null || typeof item.name !== "string" || typeof item.isClient !== "boolean" || typeof item.signedUpAt !== "string"
      || Number.isNaN(Date.parse(item.signedUpAt))) return null;
    const leadId = item.leadId === null ? null : chineseLessonUuid(item.leadId);
    const caseId = item.caseId === null ? null : chineseLessonUuid(item.caseId);
    if ((item.leadId !== null && leadId === null) || (item.caseId !== null && caseId === null)) return null;
    items.push({ name: item.name, isClient: item.isClient, leadId, caseId, leadClosed: item.leadClosed === true, signedUpAt: item.signedUpAt });
  }
  return { count: row.count, items };
}

/** Ответ `staff_chinese_courses_v1` и обеих записывающих RPC сотрудника. */
export function parseChineseStaffCourses(value: unknown): readonly ChineseStaffCourse[] | null {
  const row = record(value);
  if (row === null || !Array.isArray(row.courses)) return null;
  const courses: ChineseStaffCourse[] = [];
  for (const entry of row.courses) {
    const course = parseCourse(entry);
    const signups = parseSignups(record(entry)?.signups);
    if (course === null || signups === null) return null;
    courses.push({ ...course, signups });
  }
  return courses;
}

export type ChineseCourseInput = Readonly<{
  id: string | null;
  title: string;
  level: ChineseCourseLevel;
  forWhom: string | null;
  schedule: string | null;
  seats: number | null;
  program: readonly string[];
}>;
export type ChineseCourseInputField = "title" | "level" | "forWhom" | "schedule" | "seats" | "program";

const CONTROL = /[\u0000-\u001f\u007f]/u;
const plain = (value: string) => value.replace(/\s+/gu, " ").trim();

/** Строгая проверка формы курса (то же, что CHECK и RPC). Шаги программы — по одному в строке. */
export function validateChineseCourseInput(
  input: Readonly<{ id: unknown; title: unknown; level: unknown; forWhom: unknown; schedule: unknown; seats: unknown; program: unknown }>,
): Readonly<{ ok: true; value: ChineseCourseInput }> | Readonly<{ ok: false; field: ChineseCourseInputField }> {
  const fail = (field: ChineseCourseInputField) => ({ ok: false as const, field });
  const text = (value: unknown) => (typeof value === "string" ? plain(value) : "");
  const title = text(input.title);
  if (title.length < 1 || title.length > CHINESE_COURSE_TITLE_LIMIT || CONTROL.test(title)) return fail("title");
  const level = CHINESE_COURSE_LEVELS.find((item) => item === input.level);
  if (!level) return fail("level");
  const forWhom = text(input.forWhom);
  if (forWhom.length > CHINESE_COURSE_FOR_WHOM_LIMIT || CONTROL.test(forWhom)) return fail("forWhom");
  const schedule = text(input.schedule);
  if (schedule.length > CHINESE_COURSE_SCHEDULE_LIMIT || CONTROL.test(schedule)) return fail("schedule");
  const rawSeats = typeof input.seats === "string" ? input.seats.trim() : "";
  const seats = rawSeats === "" ? null : Number(rawSeats);
  if (seats !== null && !(/^\d+$/u.test(rawSeats) && seats >= 1 && seats <= CHINESE_COURSE_SEATS_LIMIT)) return fail("seats");
  const program = (typeof input.program === "string" ? input.program.split(/\r?\n/u) : []).map(plain).filter(Boolean);
  if (program.length > CHINESE_COURSE_STEPS_LIMIT
    || program.some((step) => step.length > CHINESE_COURSE_STEP_LIMIT || CONTROL.test(step))) return fail("program");
  const id = input.id === null || input.id === "" ? null : chineseLessonUuid(input.id);
  if (input.id !== null && input.id !== "" && id === null) return fail("title");
  return { ok: true, value: { id, title, level, forWhom: forWhom || null, schedule: schedule || null, seats, program } };
}

/**
 * Заготовки программы по уровню — черновик для преподавателя, не обещание студенту: в форме CRM кнопка «Заполнить по
 * уровню», опубликуется только то, что сотрудник сохранил в курсе. Темы придуманы своими словами по обычной шкале HSK 1–4
 * и с официальной программой экзамена не сверялись: перед первым набором их проверяет преподаватель.
 */
export const CHINESE_PROGRAM_TEMPLATES: Partial<Record<ChineseCourseLevel, readonly string[]>> = {
  hsk1: ["Пиньинь и тоны", "Приветствия и знакомство", "Числа, даты и время", "Семья и люди вокруг", "Еда и покупки", "Учёба и расписание"],
  hsk2: ["Распорядок дня", "Дорога и транспорт", "Погода и одежда", "Здоровье", "Увлечения и свободное время", "Простые планы на неделю"],
  hsk3: ["Дом и город", "Учёба и работа", "Путешествия", "Праздники и традиции", "Рассказ о событиях", "Чтение коротких текстов"],
  hsk4: ["Учёба в университете", "Работа и планы на будущее", "Общество и технологии", "Здоровый образ жизни", "Мнения и аргументы", "Чтение и письмо на экзамене HSK 4"],
};
