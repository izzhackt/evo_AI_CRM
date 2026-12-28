/**
 * Отбор каталога «Университетов» сотрудников (28.12.2026): поиск, страна, город, уровень и язык обучения вместе и число вузов у
 * каждого варианта меню. Чистые правила без чтений и без React: страница читает весь каталог одним лёгким вызовом (364, 493), а здесь
 * он отбирается. Уровень и язык — всегда про одну и ту же программу: «Магистратура» и «Английский» находят вуз, где есть
 * магистратура на английском, а не вуз с магистратурой и каким-нибудь английским курсом.
 */
import { UNIVERSITY_LEVELS, parseUniversityFilters, type UniversityFilters, type UniversityLevel } from "../platform-university-catalog.ts";
import { filterBySearch } from "../search-match.ts";
import { STUDY_COUNTRY_CODES } from "../study-countries.ts";
import { NO_CITY_LABEL, NO_CITY_PARAM, compareByLocale, parseGeoCityParam, universityCityRef, type CityDirectory, type CityRef } from "../university-geo-groups.ts";
import { listItemProgramCount, type UniversityListItem } from "../university-list-item.ts";
import { isTeachingLanguage, teachingLanguageCodes, teachingLanguageLabel } from "../university-teaching-languages.ts";
import { sortCatalogueRows, type UniversityCatalogueRow } from "./university-view.ts";

/** Что выбрано на странице; пустая строка — фильтра нет. Город — ключ, как в адресе страниц стран; язык — код. */
export type UniversityChoice = UniversityFilters & Readonly<{ city: string; language: string }>;
/** Вариант меню и сколько вузов он покажет при остальных выбранных фильтрах; без числа — каталог длиннее предела чтения. */
export type BrowseOption = Readonly<{ key: string; label: string; count?: number }>;
export type CatalogueBrowse = Readonly<{
  rows: readonly UniversityCatalogueRow[];
  countries: readonly BrowseOption[];
  cities: readonly BrowseOption[];
  levels: readonly Readonly<{ key: UniversityLevel; count?: number }>[];
  /** `null` — база языков обучения ещё не отдаёт (до миграции 493). */
  languages: readonly BrowseOption[] | null;
}>;

/** Адрес страницы: прежние параметры каталога, `city` и `language`. Лишний, повторный или неверный — `null` (404). */
export function parseUniversityChoice(params: Record<string, string | string[] | undefined>): UniversityChoice | null {
  const { city = "", language = "", ...rest } = params;
  const filters = parseUniversityFilters(rest);
  if (!filters || typeof city !== "string" || typeof language !== "string") return null;
  if ((city !== "" && parseGeoCityParam(city) === undefined) || (language !== "" && !isTeachingLanguage(language))) return null;
  return { ...filters, city, language };
}

type Entry = Readonly<{
  university: UniversityListItem;
  city: CityRef | null;
  taught: readonly Readonly<{ level: UniversityLevel; codes: readonly string[]; count: number }>[];
}>;

/** Сколько программ вуза подходит под уровень и язык. */
function programsOf({ university, taught }: Entry, level: UniversityLevel | "", language: string): number {
  if (!language) return listItemProgramCount(university, level);
  return taught.reduce((total, row) => total + ((!level || row.level === level) && row.codes.includes(language) ? row.count : 0), 0);
}

const cityKey = (entry: Entry) => entry.city?.key ?? NO_CITY_PARAM;
/** Место страны в меню: страны, которые видят студенты, — в порядке продукта, остальные — после них по названию. */
export function compareCountries(a: Readonly<{ key: string; label: string }>, b: Readonly<{ key: string; label: string }>): number {
  const place = (code: string) => (STUDY_COUNTRY_CODES.includes(code) ? STUDY_COUNTRY_CODES.indexOf(code) : STUDY_COUNTRY_CODES.length);
  return place(a.key) - place(b.key) || compareByLocale(a.label, b.label);
}

/** Варианты с числом вузов; пустых нет, порядок — как встретились. */
function tally(entries: readonly Entry[], optionOf: (entry: Entry) => Readonly<{ key: string; label: string }>): BrowseOption[] {
  const found = new Map<string, { key: string; label: string; count: number }>();
  for (const entry of entries) {
    const { key, label } = optionOf(entry), known = found.get(key);
    if (known) known.count += 1; else found.set(key, { key, label, count: 1 });
  }
  return [...found.values()];
}

/**
 * Каталог под выбранные фильтры. У каждого меню числа считаются по остальным фильтрам, поэтому нажатие на вариант показывает ровно
 * столько вузов, сколько обещано. Город принадлежит стране: меню стран его не учитывает — смена страны город сбрасывает.
 * Поиск — тот же, что у других списков (`search-match`): название, город по-русски и подписью карточки, страна.
 */
export function browseCatalogue(items: readonly UniversityListItem[], choice: UniversityChoice, directory: CityDirectory | null, countryName: (code: string) => string): CatalogueBrowse {
  const entries: Entry[] = items.map((university) => ({
    university, city: universityCityRef(university, directory),
    taught: (university.languages ?? []).map(({ level, language, count }) => ({ level, codes: teachingLanguageCodes(language), count })),
  }));
  const found = filterBySearch(entries, choice.query, ({ university: { content }, city }) => [content.name, city?.label, content.city, countryName(content.country)]);
  const inCountry = found.filter((entry) => !choice.country || entry.university.content.country === choice.country);
  const inCity = inCountry.filter((entry) => !choice.city || cityKey(entry) === choice.city);
  const fits = (entry: Entry) => programsOf(entry, choice.level, choice.language) > 0;
  const count = (level: UniversityLevel | "", language: string) => inCity.filter((entry) => programsOf(entry, level, language) > 0).length;
  const languages = [...new Set(entries.flatMap((entry) => entry.taught.flatMap((row) => row.codes)))];
  return {
    rows: sortCatalogueRows(inCity.filter(fits).map((entry) => ({ university: entry.university, city: entry.city, programs: programsOf(entry, choice.level, choice.language) })), choice.sort),
    countries: tally(found.filter(fits), ({ university: { content } }) => ({ key: content.country, label: countryName(content.country) })).sort(compareCountries),
    cities: tally(inCountry.filter(fits), (entry) => ({ key: cityKey(entry), label: entry.city?.label ?? NO_CITY_LABEL }))
      .sort((a, b) => Number(a.key === NO_CITY_PARAM) - Number(b.key === NO_CITY_PARAM) || compareByLocale(a.label, b.label)),
    levels: UNIVERSITY_LEVELS.map((key) => ({ key, count: count(key, choice.language) })).filter((row) => row.count > 0),
    languages: items.every((item) => item.languages === null) ? null
      : languages.map((key) => ({ key, label: teachingLanguageLabel(key), count: count(choice.level, key) }))
        .filter((row) => row.count > 0).sort((a, b) => b.count - a.count || compareByLocale(a.label, b.label)),
  };
}
