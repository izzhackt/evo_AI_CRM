/**
 * Лёгкая строка каталога «Университетов» сотрудников (миграция 364, `staff_university_catalog_rows_v1`): то, что
 * рисуют список, страны, страна и город, без программ целиком — число программ по уровням. Карточку целиком
 * читает только страница вуза. Модуль нейтральный (без server-only): сервер и тесты зовут одни и те же функции.
 * Чтение терпимое: лишние ключи ответа (прежний `deadlinePrograms`) игнорируются, а языков обучения (миграция 495) может ещё не быть.
 */
import {
  UNIVERSITY_LEVELS, UNIVERSITY_MAX_PROGRAMS, UNIVERSITY_PHOTOS, universityDate, universityText, universityUuid,
  type PublishedUniversity, type UniversityContent, type UniversityLevel, type UniversityPhotoKey,
} from "./platform-university-catalog.ts";

/** Сколько программ уровня на языке; язык — словами карточки («Английский или китайский — по потоку»). */
export type UniversityLanguagePrograms = Readonly<{ level: UniversityLevel; language: string; count: number }>;

export type UniversityListItem = Readonly<{
  id: string;
  version: number;
  publishedAt: string;
  content: Readonly<Pick<UniversityContent, "name" | "country" | "city" | "verifiedOn" | "photoKey">>;
  /** Программ по уровням; уровня без программ нет. */
  levels: Readonly<Partial<Record<UniversityLevel, number>>>;
  /** Программы по уровню и языку обучения (миграция 495); программ без языка здесь нет. `null` — база этого ещё не отдаёт. */
  languages: readonly UniversityLanguagePrograms[] | null;
}>;
/** Весь отфильтрованный каталог или «больше предела»: тогда страница читает прежние страницы сервера по названию. */
export type UniversityListRead = Readonly<{ complete: true; items: readonly UniversityListItem[] }> | Readonly<{ complete: false }>;

/** Предел одного ответа — как у SQL 364 (прежнее полное чтение: 40 страниц по 30). */
export const UNIVERSITY_LIST_LIMIT = 1200;

/** Та же проекция из полной карточки, что у SQL 364 и 495: страница сервера по названию и тесты. */
export function universityListItem(university: PublishedUniversity): UniversityListItem {
  const { content } = university;
  const levels: Partial<Record<UniversityLevel, number>> = {};
  const languages: { level: UniversityLevel; language: string; count: number }[] = [];
  for (const { level, language } of content.programs) {
    levels[level] = (levels[level] ?? 0) + 1;
    if (language === null) continue;
    const known = languages.find((row) => row.level === level && row.language === language);
    if (known) known.count += 1; else languages.push({ level, language, count: 1 });
  }
  return {
    id: university.id, version: university.version, publishedAt: university.publishedAt,
    content: { name: content.name, country: content.country, city: content.city, verifiedOn: content.verifiedOn, photoKey: content.photoKey },
    levels, languages,
  };
}

/** Вуз в окне «Вуз из каталога»: название и место; программы читаются по `id`, когда вуз открыли. */
export type PreparationUniversity = Readonly<{ id: string; name: string; city: string | null; country: string }>;
export type PreparationUniversityPage = Readonly<{ items: readonly PreparationUniversity[]; nextOffset: number | null }>;
export const PREPARATION_UNIVERSITY_PAGE = 30;

/** Страница окна по `offset`: вузы страны дела — первыми, внутри обеих групп порядок каталога (по названию). */
export function preparationUniversityPage(items: readonly UniversityListItem[], countryCode: string | null, offset: number): PreparationUniversityPage {
  const ordered = countryCode
    ? [...items.filter((item) => item.content.country === countryCode), ...items.filter((item) => item.content.country !== countryCode)]
    : items;
  const end = offset + PREPARATION_UNIVERSITY_PAGE;
  return {
    items: ordered.slice(offset, end).map(({ id, content }) => ({ id, name: content.name, city: content.city, country: content.country })),
    nextOffset: end < ordered.length ? end : null,
  };
}

/** Сколько программ в карточке; с фильтром уровня — сколько программ этого уровня. */
export function listItemProgramCount(item: UniversityListItem, level: UniversityLevel | ""): number {
  if (level) return item.levels[level] ?? 0;
  return UNIVERSITY_LEVELS.reduce((total, key) => total + (item.levels[key] ?? 0), 0);
}

type Row = Record<string, unknown>;
const object = (value: unknown): Row | null => (value !== null && typeof value === "object" && !Array.isArray(value) ? value as Row : null);
const exact = (row: Row, keys: readonly string[]) => Object.keys(row).length === keys.length && keys.every((key) => Object.hasOwn(row, key));
/** Терпимое чтение: нужные ключи есть, лишние не мешают (новый столбец SQL не ломает выпущенный веб). */
const has = (row: Row, keys: readonly string[]) => keys.every((key) => Object.hasOwn(row, key));
const isLevel = (value: unknown): value is UniversityLevel => typeof value === "string" && (UNIVERSITY_LEVELS as readonly string[]).includes(value);

/** Языки обучения только помогают отбирать: ключа нет или он неверный — вуз остаётся в списке, а фильтра по языку у него нет. */
function languagePrograms(value: unknown): UniversityLanguagePrograms[] | null {
  if (!Array.isArray(value)) return null;
  const rows: UniversityLanguagePrograms[] = [];
  for (const entry of value) {
    const row = object(entry);
    if (!row || !isLevel(row.level) || !universityText(row.language, 100) || typeof row.count !== "number" || !Number.isSafeInteger(row.count) || row.count < 1) return null;
    rows.push({ level: row.level, language: row.language, count: row.count });
  }
  return rows;
}

function listItem(value: unknown): UniversityListItem | null {
  const row = object(value), content = object(row?.content), levels = object(row?.levels), id = universityUuid(row?.id);
  if (!row || !has(row, ["id", "version", "publishedAt", "content", "levels"]) || !id
    || !Number.isSafeInteger(row.version) || Number(row.version) < 1
    || typeof row.publishedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(row.publishedAt) || Number.isNaN(Date.parse(row.publishedAt))
    || !content || !has(content, ["name", "country", "city", "verifiedOn", "photoKey"])
    || !universityText(content.name, 300) || !universityText(content.country, 2) || !/^[A-Z]{2}$/.test(content.country)
    || !(content.city === null || universityText(content.city, 200)) || !universityDate(content.verifiedOn)
    || !(content.photoKey === null || (typeof content.photoKey === "string" && Object.hasOwn(UNIVERSITY_PHOTOS, content.photoKey)))
    || !levels) return null;
  const counts: Partial<Record<UniversityLevel, number>> = {};
  let total = 0;
  for (const [level, count] of Object.entries(levels)) {
    if (!isLevel(level) || typeof count !== "number" || !Number.isSafeInteger(count) || count < 1) return null;
    counts[level] = count;
    total += count;
  }
  if (total < 1 || total > UNIVERSITY_MAX_PROGRAMS) return null;
  return {
    id, version: row.version as number, publishedAt: row.publishedAt,
    content: { name: content.name, country: content.country, city: content.city as string | null, verifiedOn: content.verifiedOn, photoKey: content.photoKey as UniversityPhotoKey | null },
    levels: counts, languages: languagePrograms(row.languages),
  };
}

/** Ответ `staff_university_catalog_rows_v1`: своя организация, точные ключи; неверный ответ — ошибка чтения, а не пустой каталог. */
export function parseUniversityListRead(value: unknown, organizationId: string): UniversityListRead | null {
  const row = object(value);
  if (!row || !exact(row, ["organizationId", "complete", "items"]) || row.organizationId !== organizationId
    || typeof row.complete !== "boolean" || !Array.isArray(row.items) || row.items.length > UNIVERSITY_LIST_LIMIT) return null;
  if (!row.complete) return row.items.length === 0 ? { complete: false } : null;
  const items: UniversityListItem[] = [], ids = new Set<string>();
  for (const entry of row.items) {
    const item = listItem(entry);
    if (!item || ids.has(item.id)) return null;
    ids.add(item.id);
    items.push(item);
  }
  return { complete: true, items };
}
