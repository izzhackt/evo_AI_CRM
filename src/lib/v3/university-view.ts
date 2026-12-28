import type { UniversityFilters } from "../platform-university-catalog.ts";
import type { CityRef } from "../university-geo-groups.ts";
import type { UniversityListItem } from "../university-list-item.ts";

/**
 * «Университеты» сотрудников: чистые правила без чтений и без React — порядок каталога, страницы и строка авторства фото
 * по-русски. Сервер и тест зовут одни и те же функции. Отбор по фильтрам — `university-browse.ts`.
 */

/** Карточек на странице (28.12.2026): делится на 2, 3 и 4 — последний ряд полный при любой ширине. */
export const UNIVERSITY_CARDS_PAGE = 24;
/** Страница сервера по названию — как у чтения `staff_university_catalog` (30). */
export const UNIVERSITY_PAGE_SIZE = 30;

/** «15.10»; год двумя цифрами — только если он не текущий: «15.01.27». */
export function formatCatalogueDay(day: string, today: string): string {
  const [year, month, date] = day.split("-");
  return year === today.slice(0, 4) ? `${date}.${month}` : `${date}.${month}.${year.slice(2)}`;
}

/** Вуз на странице: его город и сколько программ подходит под выбранные уровень и язык. */
export type UniversityCatalogueRow = Readonly<{
  university: UniversityListItem;
  city: CityRef | null;
  programs: number;
}>;

const byName = new Intl.Collator("ru", { sensitivity: "base", numeric: true });

/**
 * Порядок по умолчанию — по названию А→Я (при равных названиях — по id). Порядок общий для всего прочитанного каталога,
 * а не внутри страницы. `sort` из адреса: «programs» — больше подходящих программ выше, при равном числе — по названию.
 */
export function sortCatalogueRows(rows: readonly UniversityCatalogueRow[], sort: UniversityFilters["sort"] = undefined): UniversityCatalogueRow[] {
  const byNameThenId = (a: UniversityCatalogueRow, b: UniversityCatalogueRow) => byName.compare(a.university.content.name, b.university.content.name)
    || (a.university.id < b.university.id ? -1 : a.university.id > b.university.id ? 1 : 0);
  return [...rows].sort((a, b) => (sort === "programs" ? b.programs - a.programs : 0) || byNameThenId(a, b));
}

export type CataloguePage = Readonly<{
  rows: readonly UniversityCatalogueRow[];
  /** Сколько университетов по фильтру — только из полного чтения. */
  total: number | null;
  /** Номер первой строки страницы (с 1); 0 — строк нет. */
  first: number;
  last: number;
  previousOffset: number | null;
  nextOffset: number | null;
  /** «full» — общий порядок всего каталога (есть меню «Порядок»); «server» — страницы сервера по названию. */
  order: "full" | "server";
}>;

/** Страница полного отсортированного каталога; смещение за концом — пустая страница с «Назад». */
export function catalogueSortedPage(rows: readonly UniversityCatalogueRow[], offset: number, size = UNIVERSITY_CARDS_PAGE): CataloguePage {
  const slice = rows.slice(offset, offset + size);
  return {
    rows: slice,
    total: rows.length,
    first: slice.length ? offset + 1 : 0,
    last: offset + slice.length,
    previousOffset: offset > 0 ? Math.max(0, Math.min(offset - size, Math.floor(Math.max(rows.length - 1, 0) / size) * size)) : null,
    nextOffset: offset + size < rows.length ? offset + size : null,
    order: "full",
  };
}

/** Каталог больше предела полного чтения: прежние страницы сервера по названию; общего числа нет — его не выдумываем. */
export function catalogueServerPage(
  rows: readonly UniversityCatalogueRow[],
  offset: number,
  nextOffset: number | null,
): CataloguePage {
  return {
    rows,
    total: null,
    first: rows.length ? offset + 1 : 0,
    last: offset + rows.length,
    previousOffset: offset > 0 ? Math.max(0, offset - UNIVERSITY_PAGE_SIZE) : null,
    nextOffset,
    order: "server",
  };
}

/** «1 программа», «3 программы», «12 программ». */
export function programsWord(count: number): string {
  const tens = count % 100, ones = count % 10;
  if (ones === 1 && tens !== 11) return "программа";
  if (ones >= 2 && ones <= 4 && (tens < 12 || tens > 14)) return "программы";
  return "программ";
}

/* -------------------------------------------------------- Авторство фото */

/**
 * Пометки лицензий фото по-русски (Э6): короткая строка авторства под фото.
 * Имена лицензий CC и авторов остаются как в источнике; английские пометки о
 * праве встраивания переведены по смыслу, без изменения условий. Неизвестная
 * пометка показывается как есть — правду не подменяем догадкой.
 */
const LICENSE_RU: Readonly<Record<string, string>> = {
  "Public domain": "общественное достояние",
  "Public domain (PD-self)": "общественное достояние",
  "Public domain (author release)": "общественное достояние",
  "CC BY 3.0 pl": "CC BY 3.0 PL",
  "Official-source embedding; no reuse license stated": "с официального сайта, лицензия не указана",
  "Official related-school source embedding; no reuse license stated": "с сайта связанной школы, лицензия не указана",
  "Official shared-campus source embedding; no reuse license stated": "с сайта общего кампуса, лицензия не указана",
  "Official partner-source embedding; no reuse license stated": "с сайта партнёра, лицензия не указана",
  "All rights reserved; official-source embedding": "все права защищены, с официального сайта",
  "© Rights holder; supplier-source embedding; no reuse license stated": "© правообладатель, с сайта поставщика, лицензия не указана",
};

export function photoLicenseRu(license: string): string {
  return LICENSE_RU[license] ?? license;
}

/**
 * Автор фото по-русски (ревью #1079): имя автора или вуза — как в
 * источнике, английские пометки при нём переведены по смыслу, тем же
 * оборотом, что уже у русских записей библиотеки («— официальный сайт;
 * фотограф не указан»). Неизвестная пометка показывается как есть.
 */
const AUTHOR_RU: readonly (readonly [RegExp, string])[] = [
  [/\s*\(official website; photographer not stated\)$/u, " — официальный сайт; фотограф не указан"],
  [/\s*\(photographer not named\)$/u, " — фотограф не указан"],
  [/^Photographs by\s+/u, ""],
  [/^Czech Wikipedia user\s+(.+)$/u, "$1, участник чешской Википедии"],
  [/^(.+?)\s+at English Wikipedia$/u, "$1, участник английской Википедии"],
];

export function photoAuthorRu(author: string): string {
  return AUTHOR_RU.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), author);
}
