import { filterBySearch, hasSearchText, matchesQuery, rankBySearch } from "../search-match.ts";

/**
 * Поиск по названию вуза (S3, план 7.3). Отдельный файл без разборщиков: его
 * выполняет браузер на первом экране «Университетов», и в клиентскую сборку не
 * попадают разборщики и библиотека фото. Сравнение — общий модуль
 * `src/lib/search-match.ts` (04.12.2026): ё = е, латиница ↔ кириллица, начало
 * слова, подстрока, опечатка.
 */
/**
 * Нормализация для поиска по названию: без регистра и диакритики, единый
 * апостроф. «Bogazici» находит «Boğaziçi», «Xi'an» находит «Xi’an».
 */
export function normalizeUniversitySearch(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/ı/gu, "i")
    .replace(/ł/gu, "l")
    .replace(/[øœ]/gu, "o")
    .replace(/ß/gu, "ss")
    .replace(/[’‘ʼ`´]/gu, "'")
    .replace(/[^\p{L}\p{N}'&]+/gu, " ")
    .trim();
}

/** Все слова запроса нашлись в тексте (общий поиск); пустой запрос ничего не находит. */
export function matchesSearch(haystack: string, query: string): boolean {
  return hasSearchText(query) && matchesQuery(query, haystack);
}

/**
 * Вузы, в названии которых (или в `search`: город, страна) нашлись все слова
 * запроса; пустой запрос ничего не находит. Лучшие совпадения сверху (название
 * целиком, начало слова, подстрока, опечатка), внутри — порядок индекса.
 */
export function searchUniversities<T extends Readonly<{ name: string; search?: string }>>(items: readonly T[], query: string): readonly T[] {
  if (!hasSearchText(query)) return [];
  return rankBySearch(items, query, (item) => [item.name, item.search]);
}

/**
 * Программы на карточке вуза у сотрудника: все слова запроса есть в названии или в описании; порядок сохраняется. Названия
 * программ английские, описания русские — по одному названию «компьютер» и «магистратура» не находили ничего.
 */
export function searchPrograms<T extends Readonly<{ title: string; summary: string }>>(items: readonly T[], query: string): readonly T[] {
  if (!hasSearchText(query)) return [];
  return filterBySearch(items, query, (item) => [item.title, item.summary]);
}

/**
 * Записи, в тексте которых нашлись все слова запроса, в прежнем порядке; пустой запрос ничего не находит. Одним проходом
 * по списку, а не `matchesSearch` на каждую строку: опечатки ищутся сразу по всем записям.
 */
export function searchByText<T>(items: readonly T[], query: string, text: (item: T) => string): readonly T[] {
  if (!hasSearchText(query)) return [];
  return filterBySearch(items, query, (item) => [text(item)]);
}
