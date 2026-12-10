/**
 * «Китайский» — бесплатные уроки китайского (решения владельца 09.12.2026, docs/design/v3/product.md). Серверный контракт —
 * миграция 417; файл клиент-безопасный (без server-only и Supabase): его читают веб и приложение (`@web/lib/portal/chinese-lesson`).
 *
 * Кому виден раздел — то же правило, что у Портала: уровень доступа `approved` (студент не клиент) — всегда; `assisted`
 * (клиент EVO) — только с выбором страны «Китай» (тот же `cscaAvailableFor`, что решает про CSCA). Это уместность
 * интерфейса; границу держит база (42501), и она считает так же.
 *
 * Чтение терпимое (лишние ключи ответа игнорируются), запись строгая (https-ссылка, тема до 80 знаков, время в будущем).
 */
import type { Locale } from "../i18n-data.ts";
import type { StudentCountryChoice } from "./country-choice.ts";
import { cscaAvailableFor } from "./csca-home-card.ts";

/** Маршрут раздела в вебе; существование страницы проверяет тест. */
export const CHINESE_LESSON_HREF = "/portal/chinese";

/** Пределы записи — CHECK миграции 417. */
export const CHINESE_LESSON_TITLE_LIMIT = 80;
export const CHINESE_LESSON_URL_MIN = 12;
export const CHINESE_LESSON_URL_LIMIT = 500;
/** «Записи уроков» (миграция 422): та же запись, что у ссылки на урок; тема обязательна. */
export const CHINESE_RECORDING_TITLE_LIMIT = CHINESE_LESSON_TITLE_LIMIT;
export const CHINESE_RECORDING_URL_LIMIT = CHINESE_LESSON_URL_LIMIT;

/** Источник лида записи и его подпись (одна подпись для всех экранов — `sourceWord` в src/lib/v3/wording.ts). */
export const CHINESE_LESSON_SOURCE_KEY = "chinese_lesson";

/** Часовой пояс уроков: время задают и показывают по Бишкеку. */
export const CHINESE_LESSON_TIME_ZONE = "Asia/Bishkek";

export type ChineseLessonTier = "approved" | "assisted";

/**
 * Виден ли раздел студенту: не клиент — да; клиент — только с выбором «Китай». `choice` `null` (выбор не прочитался) для
 * клиента значит «нет»: раздела нет, как нет и CSCA.
 */
export function chineseLessonAvailableFor(
  accessTier: unknown,
  choice: Pick<StudentCountryChoice, "country"> | null,
): boolean {
  if (accessTier === "approved") return true;
  return accessTier === "assisted" && cscaAvailableFor(choice);
}

export type ChineseLesson = Readonly<{
  id: string;
  startsAt: string;
  title: string | null;
  signedUp: boolean;
  signedUpAt: string | null;
  /** Ссылка на эфир — только у записавшегося (у остальных `null`, даже если сервер прислал). */
  joinUrl: string | null;
}>;

/** Запись прошедшего урока: тема и ссылка (только https), `addedAt` - момент добавления. */
export type ChineseLessonRecording = Readonly<{ id: string; title: string; url: string; addedAt: string }>;

export type ChineseLessonCard = Readonly<{
  /** Для кого карточка: не клиент (`prospect`) или клиент с Китаем (`client`). */
  audience: "prospect" | "client";
  lesson: ChineseLesson | null;
  /** Записи прошедших уроков, новые первыми; пусто - раздела записей на экране нет. */
  recordings: readonly ChineseLessonRecording[];
}>;

/** Состояние карточки: урока нет, можно записаться, записан. */
export type ChineseLessonState = "empty" | "open" | "signed";

export function chineseLessonState(card: ChineseLessonCard): ChineseLessonState {
  if (card.lesson === null) return "empty";
  return card.lesson.signedUp && card.lesson.joinUrl !== null ? "signed" : "open";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u;

export function chineseLessonUuid(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value.toLowerCase() : null;
}

function instant(value: unknown): string | null {
  return typeof value === "string" && ISO_INSTANT.test(value) && !Number.isNaN(Date.parse(value)) ? value : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Ссылка на эфир: только https, без пробелов и управляющих знаков, в пределах 12–500 знаков. */
export function isChineseLessonJoinUrl(value: unknown): value is string {
  return typeof value === "string"
    && value.length >= CHINESE_LESSON_URL_MIN
    && value.length <= CHINESE_LESSON_URL_LIMIT
    && /^https:\/\/[^\s\u0000-\u001f\u007f]+$/u.test(value);
}

/**
 * Список записей из ответа (миграция 422). Чтение терпимое: нет ключа или не список - пусто, неверные элементы
 * (не https, нет темы, битый id или время) отбрасываются, остальные остаются.
 */
export function parseChineseLessonRecordings(value: unknown): ChineseLessonRecording[] {
  if (!Array.isArray(value)) return [];
  const items: ChineseLessonRecording[] = [];
  for (const entry of value) {
    const item = record(entry);
    const id = item ? chineseLessonUuid(item.id) : null;
    const addedAt = item ? instant(item.addedAt) : null;
    if (item === null || id === null || addedAt === null || typeof item.title !== "string" || item.title.trim() === ""
      || item.title.length > CHINESE_RECORDING_TITLE_LIMIT || !isChineseLessonJoinUrl(item.url)) continue;
    items.push({ id, title: item.title, url: item.url, addedAt });
  }
  return items;
}

function parseTitle(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string" || value.length < 1 || value.length > CHINESE_LESSON_TITLE_LIMIT) return undefined;
  return value;
}

/** Ответ `portal_chinese_lesson_v1` и обеих записывающих RPC. Неполная форма — `null` (честная ошибка, не пустая карточка). */
export function parseChineseLessonCard(value: unknown): ChineseLessonCard | null {
  const row = record(value);
  if (row === null || (row.audience !== "prospect" && row.audience !== "client") || !Object.hasOwn(row, "lesson")) return null;
  const recordings = parseChineseLessonRecordings(row.recordings);
  if (row.lesson === null) return { audience: row.audience, lesson: null, recordings };
  const lesson = record(row.lesson);
  const id = lesson ? chineseLessonUuid(lesson.id) : null;
  const startsAt = lesson ? instant(lesson.startsAt) : null;
  const title = lesson ? parseTitle(lesson.title) : undefined;
  if (lesson === null || id === null || startsAt === null || title === undefined || typeof lesson.signedUp !== "boolean") return null;
  if (!lesson.signedUp) {
    return { audience: row.audience, lesson: { id, startsAt, title, signedUp: false, signedUpAt: null, joinUrl: null }, recordings };
  }
  const signedUpAt = instant(lesson.signedUpAt);
  if (signedUpAt === null || !isChineseLessonJoinUrl(lesson.joinUrl)) return null;
  return { audience: row.audience, lesson: { id, startsAt, title, signedUp: true, signedUpAt, joinUrl: lesson.joinUrl }, recordings };
}

export type ChineseLessonActionResult =
  | Readonly<{ ok: true; card: ChineseLessonCard }>
  /** `changed`: урок снят или заменён, пока карточка была открыта; `card` — свежее чтение (или `null`, если его не вышло). */
  | Readonly<{ ok: false; reason: "changed"; card: ChineseLessonCard | null }>
  | Readonly<{ ok: false; reason: "unavailable" }>;

// ---------------------------------------------------------------------------
// Показ
// ---------------------------------------------------------------------------

/** «суббота, 5 декабря, 11:00» по Бишкеку; `null` — время не разобралось. */
export function chineseLessonWhen(startsAt: string, locale: Locale): string | null {
  const date = new Date(startsAt);
  if (Number.isNaN(date.valueOf())) return null;
  return new Intl.DateTimeFormat(locale === "ky" ? "ky" : "ru", {
    timeZone: CHINESE_LESSON_TIME_ZONE,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

/** Дата добавления записи по Бишкеку: «10.12.2026»; `null` - момент не разобрался. */
export function chineseRecordingDate(addedAt: string, locale: Locale): string | null {
  const date = new Date(addedAt);
  if (Number.isNaN(date.valueOf())) return null;
  return new Intl.DateTimeFormat(locale === "ky" ? "ky" : "ru", {
    timeZone: CHINESE_LESSON_TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}

/** Ссылка в строке карточки без схемы и хвостового «/»: «zoom.us/j/1234567890». */
export function chineseLessonLinkText(joinUrl: string): string {
  return joinUrl.replace(/^https:\/\//u, "").replace(/\/$/u, "");
}

// ---------------------------------------------------------------------------
// CRM: ввод и чтение сотрудника
// ---------------------------------------------------------------------------

export type ChineseLessonStaffSignup = Readonly<{
  name: string;
  isClient: boolean;
  leadId: string | null;
  caseId: string | null;
  signedUpAt: string;
}>;

export type ChineseLessonStaff = Readonly<{
  lesson: Readonly<{ id: string; startsAt: string; title: string | null; joinUrl: string; past: boolean }> | null;
  signups: Readonly<{ count: number; items: readonly ChineseLessonStaffSignup[] }>;
  recordings: readonly ChineseLessonRecording[];
}>;

/** Ответ `staff_chinese_lesson_v1` и обеих записывающих RPC сотрудника; лишние ключи пропускаются. */
export function parseChineseLessonStaff(value: unknown): ChineseLessonStaff | null {
  const row = record(value);
  const signups = row ? record(row.signups) : null;
  if (row === null || signups === null || !Object.hasOwn(row, "lesson")) return null;
  if (typeof signups.count !== "number" || !Number.isInteger(signups.count) || signups.count < 0 || !Array.isArray(signups.items)) return null;
  const items: ChineseLessonStaffSignup[] = [];
  for (const entry of signups.items) {
    const item = record(entry);
    const signedUpAt = item ? instant(item.signedUpAt) : null;
    if (item === null || typeof item.name !== "string" || typeof item.isClient !== "boolean" || signedUpAt === null) return null;
    const leadId = item.leadId === null ? null : chineseLessonUuid(item.leadId);
    const caseId = item.caseId === null ? null : chineseLessonUuid(item.caseId);
    if ((item.leadId !== null && leadId === null) || (item.caseId !== null && caseId === null)) return null;
    items.push({ name: item.name, isClient: item.isClient, leadId, caseId, signedUpAt });
  }
  const recordings = parseChineseLessonRecordings(row.recordings);
  if (row.lesson === null) return { lesson: null, signups: { count: signups.count, items }, recordings };
  const lesson = record(row.lesson);
  const id = lesson ? chineseLessonUuid(lesson.id) : null;
  const startsAt = lesson ? instant(lesson.startsAt) : null;
  const title = lesson ? parseTitle(lesson.title) : undefined;
  if (lesson === null || id === null || startsAt === null || title === undefined || !isChineseLessonJoinUrl(lesson.joinUrl)
    || typeof lesson.past !== "boolean") return null;
  return { lesson: { id, startsAt, title, joinUrl: lesson.joinUrl, past: lesson.past }, signups: { count: signups.count, items }, recordings };
}

export type ChineseLessonInput = Readonly<{ startsAt: string; title: string | null; joinUrl: string }>;
export type ChineseLessonInputField = "date" | "time" | "title" | "url";

/**
 * Дата и время формы (Бишкек, UTC+6 без перехода на летнее время) → момент ISO. `null` — дата или время не настоящие.
 * Проверяется календарь (31 февраля не бывает), а не только форма.
 */
export function bishkekMomentToIso(date: unknown, time: unknown): string | null {
  if (typeof date !== "string" || typeof time !== "string") return null;
  const d = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(date);
  const t = /^(\d{2}):(\d{2})$/u.exec(time);
  if (!d || !t) return null;
  const [year, month, day, hour, minute] = [d[1], d[2], d[3], t[1], t[2]].map(Number);
  const probe = new Date(Date.UTC(year, month - 1, day, hour, minute));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day
    || hour > 23 || minute > 59) return null;
  return new Date(probe.getTime() - 6 * 3_600_000).toISOString().replace(/\.\d{3}Z$/u, "Z");
}

/** Обратно: момент → поля формы по Бишкеку («2026-12-12», «11:00»). */
export function isoToBishkekFields(startsAt: string): Readonly<{ date: string; time: string }> | null {
  const ms = Date.parse(startsAt);
  if (Number.isNaN(ms)) return null;
  const local = new Date(ms + 6 * 3_600_000).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

/** Строгая проверка формы «Задать урок» (то же, что CHECK и RPC 417). Первое неверное поле — в `field`. */
export function validateChineseLessonInput(
  input: Readonly<{ date: unknown; time: unknown; title: unknown; url: unknown }>,
  now: Date = new Date(),
  /** Время действующего урока: у идущего урока можно поправить ссылку и тему, не меняя время (как в RPC 417). */
  currentStartsAt: string | null = null,
): Readonly<{ ok: true; value: ChineseLessonInput }> | Readonly<{ ok: false; field: ChineseLessonInputField }> {
  const startsAt = bishkekMomentToIso(input.date, input.time);
  if (startsAt === null) return { ok: false, field: bishkekMomentToIso(input.date, "12:00") === null ? "date" : "time" };
  const ms = Date.parse(startsAt);
  const unchanged = currentStartsAt !== null && Date.parse(currentStartsAt) === ms;
  if ((ms <= now.getTime() && !unchanged) || ms > now.getTime() + 366 * 86_400_000) return { ok: false, field: "date" };
  if (typeof input.title !== "string") return { ok: false, field: "title" };
  const title = input.title.trim();
  if (title.length > CHINESE_LESSON_TITLE_LIMIT || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(title)) {
    return { ok: false, field: "title" };
  }
  if (typeof input.url !== "string") return { ok: false, field: "url" };
  const url = input.url.trim();
  if (!isChineseLessonJoinUrl(url)) return { ok: false, field: "url" };
  return { ok: true, value: { startsAt, title: title === "" ? null : title, joinUrl: url } };
}

export type ChineseRecordingInput = Readonly<{ title: string; url: string }>;

/** Строгая проверка формы «Записи уроков» (то же, что RPC 422): тема 1-80 знаков без управляющих, ссылка https. */
export function validateChineseRecordingInput(
  input: Readonly<{ title: unknown; url: unknown }>,
): Readonly<{ ok: true; value: ChineseRecordingInput }> | Readonly<{ ok: false; field: "title" | "url" }> {
  if (typeof input.title !== "string") return { ok: false, field: "title" };
  const title = input.title.trim();
  if (title === "" || title.length > CHINESE_RECORDING_TITLE_LIMIT || /[\u0000-\u001f\u007f]/u.test(title)) {
    return { ok: false, field: "title" };
  }
  if (typeof input.url !== "string") return { ok: false, field: "url" };
  const url = input.url.trim();
  if (!isChineseLessonJoinUrl(url)) return { ok: false, field: "url" };
  return { ok: true, value: { title, url } };
}

export type ChineseLessonStaffResult =
  | Readonly<{ ok: true; staff: ChineseLessonStaff }>
  | Readonly<{ ok: false; reason: "forbidden" | "invalid" | "unavailable" }>;
