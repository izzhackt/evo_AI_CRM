/**
 * Один список стран продукта (решение владельца 16.10.2026, Польша возвращена 04.12.2026, Австрия и Германия
 * добавлены 17.12.2026): CN, MY, AE, TR, IT, CZ, PL, AT, DE в этом порядке и «Пока не решил» для форм, которым он нужен. С
 * 03.12.2026 тот же файл — источник пяти направлений сотрудников (CN, MY,
 * EUROPE, AE, TR, слово владельца: «add direction to study-countries.json…
 * derive the rest from it»): у каждой страны поле `direction`, а секция
 * `directions` задаёт порядок и подписи (порядок из стран не выводится, у
 * «Европы» своей страны нет).
 *
 * Источник один: `study-countries.json`. Этот модуль читает его для веба и
 * CRM; iPhone берёт тот же файл ресурсом bundle (`ios/project.yml`, Swift
 * `JSONDecoder` пропускает новые поля); база держит коды стран в
 * `platform_private.study_country_codes()` (миграции 282, 399 и 452) и направления в
 * своих проверках и функциях — тесты сверяют их с этим файлом
 * (`tests/staff-directions.test.mjs`). Гражданство анкеты (все ISO-страны) —
 * не этот список.
 *
 * Файл клиент-безопасный: без server-only и без Supabase.
 */
import source from "./study-countries.json" with { type: "json" };

export type StudyCountryLocale = "ru" | "ky";

type StudyCountryEntry = Readonly<{ code: string; ru: string; ky: string; website: string; direction: string | null }>;

const ISO_CODE = /^[A-Z]{2}$/;

/**
 * Пять направлений сотрудников. TypeScript не выводит буквальные значения из JSON, поэтому для типа они названы здесь
 * один раз и сверяются с секцией `directions` файла при импорте: файл и тип разошлись — сборка ломается.
 */
const STAFF_DIRECTION_TYPE = ["CN", "MY", "EUROPE", "AE", "TR"] as const;
export type StaffDirection = (typeof STAFF_DIRECTION_TYPE)[number];

function entry(value: unknown, code: RegExp, withDirection: boolean): StudyCountryEntry {
  if (typeof value !== "object" || value === null) throw new Error("study-countries.json: invalid entry");
  const row = value as Record<string, unknown>;
  const keys = withDirection ? "code,direction,ky,ru,website" : "code,ky,ru,website";
  if (Object.keys(row).sort().join(",") !== keys) throw new Error("study-countries.json: invalid keys");
  for (const key of ["code", "ru", "ky", "website"] as const) {
    const text = row[key];
    if (typeof text !== "string" || text.length === 0 || text !== text.trim()) throw new Error(`study-countries.json: invalid ${key}`);
  }
  if (!code.test(row.code as string)) throw new Error("study-countries.json: invalid code");
  if (withDirection && !(STAFF_DIRECTION_TYPE as readonly unknown[]).includes(row.direction)) {
    throw new Error(`study-countries.json: ${String(row.code)} has an unknown direction`);
  }
  return Object.freeze({
    code: row.code as string, ru: row.ru as string, ky: row.ky as string, website: row.website as string,
    direction: withDirection ? (row.direction as string) : null,
  });
}

type StaffDirectionEntry = Readonly<{ code: StaffDirection; ru: string; note: string | null }>;

function directionEntry(value: unknown): StaffDirectionEntry {
  if (typeof value !== "object" || value === null) throw new Error("study-countries.json: invalid direction");
  const row = value as Record<string, unknown>;
  const keys = Object.keys(row).sort().join(",");
  if (keys !== "code,ru" && keys !== "code,note,ru") throw new Error("study-countries.json: invalid direction keys");
  for (const key of keys.split(",")) {
    const text = row[key];
    if (typeof text !== "string" || text.length === 0 || text !== text.trim()) throw new Error(`study-countries.json: invalid direction ${key}`);
  }
  return Object.freeze({ code: row.code as StaffDirection, ru: row.ru as string, note: (row.note as string | undefined) ?? null });
}

// Проверка формы при импорте: неверный файл ломает сборку и тесты, а не
// тихо показывает неполный список.
const COUNTRIES: readonly StudyCountryEntry[] = Object.freeze(source.countries.map((row) => entry(row, ISO_CODE, true)));
const UNDECIDED: StudyCountryEntry = entry(source.undecided, /^undecided$/, false);
if (COUNTRIES.length === 0
  || new Set(COUNTRIES.map((row) => row.code)).size !== COUNTRIES.length
  || new Set([...COUNTRIES, UNDECIDED].map((row) => row.website)).size !== COUNTRIES.length + 1) {
  throw new Error("study-countries.json: duplicate codes or website values");
}
const DIRECTIONS: readonly StaffDirectionEntry[] = Object.freeze((source.directions as unknown[]).map(directionEntry));
if (DIRECTIONS.map((row) => row.code).join(",") !== STAFF_DIRECTION_TYPE.join(",")) {
  throw new Error("study-countries.json: directions must be exactly CN, MY, EUROPE, AE, TR in this order (and the TypeScript type)");
}
for (const row of DIRECTIONS) {
  // У каждого направления, кроме «Европы», есть страна продукта; «Европа» держит и страны вне шести (прежние значения анкеты).
  if (row.code !== "EUROPE" && !COUNTRIES.some((country) => country.direction === row.code)) {
    throw new Error(`study-countries.json: direction ${row.code} has no country`);
  }
}

/** Коды стран в порядке продукта. */
export const STUDY_COUNTRY_CODES: readonly string[] = Object.freeze(COUNTRIES.map((row) => row.code));

/** Значение «Пока не решил» в формах, которым оно нужно. Это не страна. */
export const STUDY_COUNTRY_UNDECIDED = UNDECIDED.code;

/** True только для кода страны из списка продукта (не для «Пока не решил»). */
export function isStudyCountryCode(value: unknown): value is string {
  return typeof value === "string" && STUDY_COUNTRY_CODES.includes(value);
}

/**
 * Название страны списка или «Пока не решил» на языке интерфейса; `null`
 * для любого другого значения (вызывающий решает, что показать).
 */
export function studyCountryName(code: string, locale: string = "ru"): string | null {
  const row = code === UNDECIDED.code ? UNDECIDED : COUNTRIES.find((item) => item.code === code);
  if (!row) return null;
  return locale === "ky" ? row.ky : row.ru;
}

export type StudyCountryOption = Readonly<{ code: string; label: string }>;

/** Варианты выбора в порядке продукта; «Пока не решил» последним, если форме он нужен. */
export function studyCountryOptions(
  locale: string = "ru",
  options: Readonly<{ undecided?: boolean }> = {},
): readonly StudyCountryOption[] {
  const rows = options.undecided ? [...COUNTRIES, UNDECIDED] : COUNTRIES;
  return rows.map((row) => ({ code: row.code, label: locale === "ky" ? row.ky : row.ru }));
}

/**
 * Значения, которые шлёт форма сайта с новым списком: девять стран и
 * «Undecided». Приёмник CRM принимает и прежние значения
 * (`website-enquiry-contract.ts`, план §6.4).
 */
export const WEBSITE_STUDY_COUNTRY_VALUES: readonly string[] = Object.freeze([
  ...COUNTRIES.map((row) => row.website),
  UNDECIDED.website,
]);

/** Значение формы сайта → код страны или «undecided»; `null` для остального. */
export function studyCountryFromWebsiteValue(value: string): string | null {
  return [...COUNTRIES, UNDECIDED].find((row) => row.website === value)?.code ?? null;
}

/**
 * Написания страны в свободном тексте дела (`student_cases.target_country`) — зеркало
 * `platform_private.study_country_from_text` (миграция 284): тот же список, сравнение без регистра, «ё» как «е».
 * Тест `tests/admissions-pipeline-steps.test.mjs` сверяет список с SQL.
 */
const COUNTRY_SPELLINGS: Readonly<Record<string, string>> = Object.freeze({
  china: "CN", "китай": "CN", "кытай": "CN", "кнр": "CN",
  malaysia: "MY", "малайзия": "MY",
  "united arab emirates": "AE", uae: "AE", "оаэ": "AE", "баэ": "AE",
  "объединенные арабские эмираты": "AE", "бириккен араб эмираттары": "AE",
  turkey: "TR", "türkiye": "TR", turkiye: "TR", "турция": "TR", "түркия": "TR",
  italy: "IT", "италия": "IT",
  czechia: "CZ", "czech republic": "CZ", "чехия": "CZ", "чешская республика": "CZ",
  poland: "PL", "польша": "PL", polska: "PL", "republic of poland": "PL",
  austria: "AT", "австрия": "AT", "österreich": "AT", osterreich: "AT", "republic of austria": "AT",
  germany: "DE", "германия": "DE", deutschland: "DE", "federal republic of germany": "DE",
});

/** Код страны продукта по свободному тексту (`CN`, «Китай», «China»); `null`, если это не одна из стран списка. */
export function studyCountryFromText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (STUDY_COUNTRY_CODES.includes(trimmed.toUpperCase())) return trimmed.toUpperCase();
  return COUNTRY_SPELLINGS[trimmed.toLowerCase().replace(/ё/gu, "е")] ?? null;
}

/** Пять направлений сотрудников в порядке продукта: CN, MY, EUROPE, AE, TR. */
export const STAFF_DIRECTIONS: readonly StaffDirection[] = Object.freeze(DIRECTIONS.map((row) => row.code));

/** True только для одного из пяти направлений. */
export function isStaffDirection(value: unknown): value is StaffDirection {
  return typeof value === "string" && (STAFF_DIRECTIONS as readonly string[]).includes(value);
}

/** Подпись направления по-русски («Европа»); `null` для любого другого значения. */
export function staffDirectionLabel(code: string | null | undefined): string | null {
  return DIRECTIONS.find((row) => row.code === code)?.ru ?? null;
}

/** Пояснение направления («Италия, Чехия, Польша, Австрия и Германия»); `null`, если его нет. */
export function staffDirectionNote(code: string | null | undefined): string | null {
  return DIRECTIONS.find((row) => row.code === code)?.note ?? null;
}

/** Направление страны продукта (IT, CZ, PL, AT, DE — EUROPE); `null` для кода вне списка. */
export function studyCountryDirection(code: string | null | undefined): StaffDirection | null {
  return (COUNTRIES.find((row) => row.code === code)?.direction as StaffDirection | undefined) ?? null;
}
