/**
 * Чистые помощники портального каталога «Атлас» (PORT-3a, план §6 «Каталог»/
 * «Карта», дизайн-контракт docs/design/portal/design-contract.md).
 *
 * Доменные типы и значения приходят из shared
 * `src/lib/platform-university-catalog.ts`; строки — только через портальный
 * словарь (`src/lib/portal/i18n.ts`), staff-словари сюда не импортируются.
 * Файл клиент-безопасный: без server-only и без Supabase.
 */
import type { Locale } from "../i18n-data.ts";
import {
  UNIVERSITY_LEVELS,
  type UniversityContent,
  type UniversityLevel,
} from "../platform-university-catalog.ts";
import { STUDY_COUNTRY_CODES, studyCountryName } from "../study-countries.ts";

/**
 * Точка на карте: сериализуемый DTO от серверной страницы к клиентской карте.
 * `place` — уже локализованная строка «город · страна» (локаль знает сервер).
 */
export type UniversityMapPin = Readonly<{
  id: string;
  name: string;
  place: string;
  lat: number;
  lng: number;
}>;

export function universityLevelKey(level: UniversityLevel): `level.${UniversityLevel}` {
  return `level.${level}`;
}

/** Уникальные уровни программ карточки в доменном порядке шкалы уровней. */
export function universityLevels(content: UniversityContent): readonly UniversityLevel[] {
  const present = new Set(content.programs.map((program) => program.level));
  return UNIVERSITY_LEVELS.filter((level) => present.has(level));
}

function localeTag(locale: Locale): "ky" | "ru" {
  return locale === "ky" ? "ky" : "ru";
}

/**
 * Название страны по ISO-коду. Страны единого списка продукта называются по
 * `study-countries.json` (RU/KY), одинаково с iPhone. Для прочих кодов
 * (избранное и история прежних стран) KY берётся из Intl (CLDR содержит ky);
 * если среда не даёт локализованное имя, честный фолбэк на RU, затем код.
 */
export function universityCountryLabel(code: string, locale: Locale): string {
  const known = studyCountryName(code, locale);
  if (known) return known;
  const tags: readonly string[] = locale === "ky" ? ["ky", "ru"] : ["ru"];
  for (const tag of tags) {
    try {
      const name = new Intl.DisplayNames([tag], { type: "region" }).of(code);
      if (name && name !== code) return name;
    } catch {
      // Локаль недоступна в этой среде — пробуем следующую.
    }
  }
  return code;
}

/**
 * Фильтр «Страна» каталога студента: только страны единого списка, в порядке
 * продукта (не по алфавиту), как и выдача каталога (282).
 */
export function universityCountryFilterOptions(locale: Locale): readonly Readonly<{ code: string; label: string }>[] {
  return STUDY_COUNTRY_CODES.map((code) => ({ code, label: universityCountryLabel(code, locale) }));
}

/** Пустой фильтр или страна единого списка; прочие коды студенту не отдаются. */
export function isStudentUniversityCountryFilter(country: string): boolean {
  return country === "" || STUDY_COUNTRY_CODES.includes(country);
}

export function universityDateLabel(value: string, locale: Locale): string {
  return new Intl.DateTimeFormat(localeTag(locale), {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${value}T12:00:00Z`));
}

export function universityMonthLabel(value: string, locale: Locale): string {
  return new Intl.DateTimeFormat(localeTag(locale), {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${value}-01T12:00:00Z`));
}

