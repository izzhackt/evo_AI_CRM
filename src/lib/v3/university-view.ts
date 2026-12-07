import type { UniversityFilters } from "../platform-university-catalog.ts";
import { listItemProgramCount, type UniversityListItem } from "../university-list-item.ts";

/**
 * «Университеты» сотрудников (Э6 плана редизайна, 27.09.2026): плотная
 * таблица вместо карточек. Чистые правила без чтений и без React:
 * порядок каталога, страницы и строка авторства фото по-русски. Сервер и тест зовут одни и те же функции.
 */

/** Строк на странице — как у чтения `staff_university_catalog` (30). */
export const UNIVERSITY_PAGE_SIZE = 30;

/** «15.10»; год двумя цифрами — только если он не текущий: «15.01.27». */
export function formatCatalogueDay(day: string, today: string): string {
  const [year, month, date] = day.split("-");
  return year === today.slice(0, 4) ? `${date}.${month}` : `${date}.${month}.${year.slice(2)}`;
}

export type UniversityCatalogueRow = Readonly<{
  university: UniversityListItem;
}>;

const byName = new Intl.Collator("ru", { sensitivity: "base", numeric: true });

/**
 * Порядок по умолчанию — по названию А→Я (при равных названиях — по id). Порядок общий для всего прочитанного каталога,
 * а не внутри страницы. `sort` из адреса: «programs» — больше программ выбранного уровня выше, при равном числе — по названию.
 */
export function sortCatalogueRows(
  items: readonly UniversityListItem[],
  level: UniversityFilters["level"],
  sort: UniversityFilters["sort"] = undefined,
): UniversityCatalogueRow[] {
  const byNameThenId = (a: UniversityCatalogueRow, b: UniversityCatalogueRow) => byName.compare(a.university.content.name, b.university.content.name)
    || (a.university.id < b.university.id ? -1 : a.university.id > b.university.id ? 1 : 0);
  const rows = items.map((university) => ({ university }));
  if (sort === "programs") return rows.sort((a, b) => catalogueProgramCount(b.university, level) - catalogueProgramCount(a.university, level) || byNameThenId(a, b));
  return rows.sort(byNameThenId);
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
export function catalogueSortedPage(rows: readonly UniversityCatalogueRow[], offset: number): CataloguePage {
  const slice = rows.slice(offset, offset + UNIVERSITY_PAGE_SIZE);
  return {
    rows: slice,
    total: rows.length,
    first: slice.length ? offset + 1 : 0,
    last: offset + slice.length,
    previousOffset: offset > 0 ? Math.max(0, Math.min(offset - UNIVERSITY_PAGE_SIZE, Math.floor(Math.max(rows.length - 1, 0) / UNIVERSITY_PAGE_SIZE) * UNIVERSITY_PAGE_SIZE)) : null,
    nextOffset: offset + UNIVERSITY_PAGE_SIZE < rows.length ? offset + UNIVERSITY_PAGE_SIZE : null,
    order: "full",
  };
}

/** Каталог больше предела полного чтения: прежние страницы сервера по названию; общего числа нет — его не выдумываем. */
export function catalogueServerPage(
  items: readonly UniversityListItem[],
  offset: number,
  nextOffset: number | null,
): CataloguePage {
  return {
    rows: items.map((university) => ({ university })),
    total: null,
    first: items.length ? offset + 1 : 0,
    last: offset + items.length,
    previousOffset: offset > 0 ? Math.max(0, offset - UNIVERSITY_PAGE_SIZE) : null,
    nextOffset,
    order: "server",
  };
}

/** Сколько программ в карточке; с фильтром уровня — сколько программ этого уровня. */
export function catalogueProgramCount(university: UniversityListItem, level: UniversityFilters["level"]): number {
  return listItemProgramCount(university, level);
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
  "Agency-source embedding; owner-accepted risk; no reuse license stated": "с сайта агентства, лицензия не указана",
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
