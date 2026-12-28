/**
 * «Университеты» карточками (28.12.2026): страница читает каталог, отбирает его `browseCatalogue`, а здесь результат превращается в
 * карточки, меню фильтров и ссылки. Серверный файл: фото (`UniversityPhoto`) и названия стран собирает сервер.
 */
import { UNIVERSITY_LEVELS, UNIVERSITY_LEVEL_LABELS, type UniversityLevel } from "@/lib/platform-university-catalog";
import { isStudyCountryCode } from "@/lib/study-countries";
import { countryHref } from "@/lib/university-geo-groups";
import { isTeachingLanguage, teachingLanguageLabel } from "@/lib/university-teaching-languages";
import type { CatalogueBrowse, UniversityChoice } from "@/lib/v3/university-browse";
import { programsWord, type CataloguePage, type UniversityCatalogueRow } from "@/lib/v3/university-view";

import type { LinkFilterMenu, LinkFilterOption } from "../list-next/link-filters-model";
import { universityCountry } from "../universities/UniversityCatalogue";
import { UniversityPhoto } from "../universities/UniversityPhoto";
import type { UniversityCardData, UniversityLink, UniversityListProps } from "./university-list-types";
import { universitiesWord } from "./UniversityGeoViews";

const BASE = "/universities";
/** На карточке — короткое слово; полное название уровня — в меню «Уровень» и на странице вуза. */
const LEVEL_SHORT: Readonly<Record<UniversityLevel, string>> = { ...UNIVERSITY_LEVEL_LABELS, foundation: "Подготовка" };
const HELP_LIMIT = "Каталог длиннее предела полного чтения: порядок — по названию, фильтры — только «Страна» и «Уровень».";
const SORT_LABELS = { name: "По названию", programs: "Больше программ" } as const;

/** Адрес каталога с выбранными фильтрами; пустые не пишутся, страница — смещением. Смена любого фильтра открывает первую страницу. */
export function universitiesHref(choice: UniversityChoice, next: Partial<UniversityChoice> = {}): string {
  const { query, country, city, level, language, sort, offset } = { ...choice, offset: 0, ...next };
  const params = new URLSearchParams(Object.entries({ q: query, country, city, level, language, sort: sort ?? "", offset: offset ? String(offset) : "" }).filter(([, value]) => value !== ""));
  const tail = params.toString();
  return tail ? `${BASE}?${tail}` : BASE;
}

function universityCard({ university, city, programs }: UniversityCatalogueRow, choice: UniversityChoice): UniversityCardData {
  const { content, levels } = university;
  const place = [choice.city ? null : city?.label, choice.country ? null : universityCountry(content.country)].filter(Boolean).join(", ");
  const known = UNIVERSITY_LEVELS.filter((level) => levels[level]).sort((a, b) => Number(b === choice.level) - Number(a === choice.level));
  return {
    id: university.id, name: content.name, place: place || null, programs: `${programs} ${programsWord(programs)}`, levels: known.map((level) => LEVEL_SHORT[level]),
    hidden: !isStudyCountryCode(content.country), photo: <UniversityPhoto content={content} variant="card" />,
  };
}

type Option = Readonly<{ key: string; label: string; count?: number }>;

/**
 * Меню фильтра: «Все …» и варианты. Выбранный вариант остаётся в меню, даже если под остальные фильтры он уже не подходит (0 вузов):
 * иначе кнопка показывала бы пустое место.
 */
function filterMenu(field: "country" | "city" | "level" | "language", label: string, all: string, choice: UniversityChoice, options: readonly Option[],
  chosen: Readonly<{ label: string; short?: string }>, link: LinkFilterMenu["link"] = null): LinkFilterMenu {
  const value = choice[field];
  const listed = !value || options.some((option) => option.key === value) ? options : [...options, { key: value, label: chosen.label, count: 0 }];
  // Город живёт внутри страны: другая страна — другие города.
  const href = (key: string) => universitiesHref(choice, { [field]: key, ...(field === "country" ? { city: "" } : {}) });
  const item = (option: Option): LinkFilterOption => ({ ...option, href: href(option.key), selected: option.key === value });
  return { key: field, label, valueLabel: value ? chosen.short ?? listed.find((option) => option.key === value)?.label ?? chosen.label : null, options: [item({ key: "", label: all }), ...listed.map(item)], link };
}

/** Меню «Страна», «Город», «Уровень» и «Язык обучения»; город и язык — только когда они прочитаны. */
export function universityMenus(choice: UniversityChoice, browse: Pick<CatalogueBrowse, "countries" | "levels"> & Partial<CatalogueBrowse>): LinkFilterMenu[] {
  const country = choice.country ? universityCountry(choice.country) : "";
  const levels = browse.levels.map(({ key, count }) => ({ key, label: UNIVERSITY_LEVEL_LABELS[key], count }));
  return [
    filterMenu("country", "Страна", "Все страны", choice, browse.countries, { label: country }, { href: "/universities/country", label: "По странам и на карте" }),
    ...(browse.cities ? [filterMenu("city", "Город", "Все города", choice, browse.cities, { label: "Другой город" }, country ? { href: countryHref(choice.country, "map"), label: `${country} на карте` } : null)] : []),
    filterMenu("level", "Уровень", "Все уровни", choice, levels, choice.level ? { label: UNIVERSITY_LEVEL_LABELS[choice.level], short: LEVEL_SHORT[choice.level] } : { label: "" }),
    ...(browse.languages ? [filterMenu("language", "Язык обучения", "Любой язык", choice, browse.languages, { label: isTeachingLanguage(choice.language) ? teachingLanguageLabel(choice.language) : "" })] : []),
  ];
}

export function universityLinks(country: string, canManage: boolean): UniversityLink[] {
  return [
    { key: "countries", label: "По странам и на карте", href: "/universities/country" },
    ...(country ? [{ key: "map" as const, label: `${universityCountry(country)} на карте`, href: countryHref(country, "map") }] : []),
    ...(canManage ? [{ key: "cities" as const, label: "Города", href: "/universities/cities" }, { key: "rates" as const, label: "Курсы валют", href: "/universities/rates" }, { key: "manage" as const, label: "Управлять каталогом", href: "/universities/manage" }] : []),
  ];
}

export function universityListProps(page: CataloguePage, choice: UniversityChoice, menus: readonly LinkFilterMenu[], catalogueSize: number | null, canManage: boolean): UniversityListProps {
  const filtered = Boolean(choice.query || menus.some((menu) => menu.valueLabel));
  const cards = page.rows.map((row) => universityCard(row, choice));
  const allHidden = cards.length > 0 && cards.every((card) => card.hidden);
  const previousHref = page.previousOffset === null ? null : universitiesHref(choice, { offset: page.previousOffset });
  return {
    cards: allHidden ? cards.map((card) => ({ ...card, hidden: false })) : cards,
    total: catalogueSize,
    found: filtered && page.total !== null ? `${page.total} ${universitiesWord(page.total)}` : null,
    help: page.order === "server" ? HELP_LIMIT : null,
    note: allHidden ? "Эти вузы не показываются студентам: страны нет в их списке." : null,
    query: choice.query,
    searchHidden: { country: choice.country, city: choice.city, level: choice.level, language: choice.language, sort: choice.sort ?? null },
    menus,
    order: page.order === "full" ? {
      key: "sort", label: "Порядок", valueLabel: SORT_LABELS[choice.sort ?? "name"],
      options: (["name", "programs"] as const).map((key) => ({ key, label: SORT_LABELS[key], href: universitiesHref(choice, { sort: key === "name" ? undefined : key }), selected: (choice.sort ?? "name") === key })),
    } : null,
    links: universityLinks(choice.country, canManage),
    paging: {
      range: page.first === 0 ? "" : `${page.first}–${page.last}${page.total === null ? "" : ` из ${page.total}`}`, previousHref,
      nextHref: page.nextOffset === null ? null : universitiesHref(choice, { offset: page.nextOffset }),
    },
    empty: previousHref && page.total !== 0 ? { title: "На этой странице университетов нет", description: "", action: { label: "К предыдущей странице", href: previousHref } }
      : filtered ? { title: "Ничего не нашлось", description: "Уберите один из фильтров или измените запрос.", action: { label: "Сбросить фильтры", href: BASE } }
        : { title: "В каталоге пока нет университетов", description: "Они появятся здесь после проверки и публикации.", action: canManage ? { label: "Управлять каталогом", href: "/universities/manage" } : null },
  };
}
