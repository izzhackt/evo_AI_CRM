import uFuzzy from "@leeoniya/ufuzzy";

/**
 * Один поиск для всех списков, где человек печатает, чтобы найти (решение владельца 04.12.2026): «Воронка поступления»,
 * Ctrl+K, «Сотрудники», вузы в кабинете и в приложении (`@web/lib/search-match`). Чистый модуль без серверных импортов.
 *
 * Как сравнивается. Запрос и поля приводятся к одному «скелету» латиницей (`searchKey`): без регистра и диакритики,
 * ё = е, кириллица (русская и кыргызская: ө ү ң) переведена в латиницу, похожие написания сведены (y = i, zh = j,
 * kh = h, ch = c, sh = x, удвоенные буквы — одна). Поэтому «Айвар» находит «Aivar», «Жанна» — «Zhanna», «Алёна» —
 * «Алена», а «хен» не находит «Чен».
 *
 * Уровни совпадения (меньше — выше в выдаче):
 *   0 — поле целиком равно запросу;
 *   1 — каждое слово запроса — начало слова поля (работает с первой буквы);
 *   2 — слово запроса стоит внутри слова (подстрока, от трёх знаков; одна-две буквы — только начало слова);
 *   3 — опечатка: одна ошибка в слове (uFuzzy, только для слов от четырёх знаков: на трёх буквах одна ошибка находит почти что угодно).
 * Слова запроса ищутся в любых полях записи («Айвар Китай» — имя и страна).
 */

export const SEARCH_LEVEL = Object.freeze({ exact: 0, prefix: 1, substring: 2, fuzzy: 3 });
export type SearchLevel = (typeof SEARCH_LEVEL)[keyof typeof SEARCH_LEVEL];
export type SearchFields = readonly (string | null | undefined)[];

/** Наименьшая длина слова (в скелете), с которой включается подстрока и опечатка. */
const SUBSTRING_FROM = 3;
const FUZZY_FROM = 4;

const CYRILLIC: Readonly<Record<string, string>> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ж: "zh", з: "z", и: "i", й: "i", к: "k", л: "l", м: "m", н: "n",
  о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y",
  ь: "", э: "e", ю: "yu", я: "ya",
  // Кыргызский и казахский: ө ү ң и соседи.
  ө: "o", ү: "u", ң: "n", ә: "a", ғ: "g", қ: "k", ұ: "u", һ: "h", і: "i", ї: "i", є: "e", ў: "u", ј: "j",
};
const LATIN: Readonly<Record<string, string>> = { ı: "i", ł: "l", ø: "o", œ: "oe", æ: "ae", ß: "ss", đ: "d", þ: "th" };

/**
 * Скелет текста для сравнения: строчная латиница и цифры, слова через один пробел. Пустая строка, если букв нет.
 * Одинаков для запроса и для полей, поэтому работает в обе стороны (кириллица ↔ латиница).
 */
export function searchKey(value: string | null | undefined): string {
  if (!value) return "";
  const latin = value
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "") // диакритика; заодно ё → е и й → и
    .toLowerCase()
    .replace(/[Ѐ-ӿ]/gu, (letter) => CYRILLIC[letter] ?? letter)
    .replace(/[ıłøœæßđþ]/gu, (letter) => LATIN[letter] ?? letter)
    .replace(/['’‘ʼ`´]/gu, "")
    .replace(/[^a-z0-9]+/gu, " ");
  return latin
    // Одно написание для разных латинских передач одних звуков: Aybek = Айбек, Zhanna = Жанна, Khasan = Хасан,
    // Chen = Чен, Sasha = Саша. Каждый двузнак — своей буквой (ch → c, sh → x), иначе «хен» (hen) нашёлся бы в «chen».
    .replace(/x/gu, "ks")
    .replace(/shch/gu, "sh")
    // kh до sh: «Исхак» (iskhak) = «Iskhak» = «Ishak».
    .replace(/kh/gu, "h")
    .replace(/sh/gu, "x")
    .replace(/ch/gu, "c")
    .replace(/zh/gu, "j")
    .replace(/y/gu, "i")
    .replace(/w/gu, "v")
    .replace(/q/gu, "k")
    // Удвоенная буква — одна: Anna = Ана, Азимбекк = Азимбек. Только пары: «zzz» не превращается в однобуквенный запрос.
    .replace(/([a-z])\1/gu, "$1")
    .trim()
    .replace(/ +/gu, " ");
}

type Prepared = Readonly<{ whole: readonly string[]; words: readonly string[]; text: string }>;

function prepare(fields: SearchFields): Prepared {
  const whole = fields.map(searchKey).filter(Boolean);
  return { whole, words: whole.flatMap((field) => field.split(" ")), text: whole.join(" ") };
}

/** Уровень одного слова запроса без опечаток или null. */
function tokenLevel(token: string, record: Prepared): SearchLevel | null {
  if (record.words.some((word) => word.startsWith(token))) return SEARCH_LEVEL.prefix;
  if (token.length >= SUBSTRING_FROM && record.words.some((word) => word.includes(token))) return SEARCH_LEVEL.substring;
  return null;
}

let fuzzy: uFuzzy | null = null;
/** Одна ошибка в слове: замена, перестановка, лишняя или пропущенная буква. */
function fuzzyEngine(): uFuzzy {
  fuzzy ??= new uFuzzy({ intraMode: 1, intraIns: 1 });
  return fuzzy;
}

/**
 * Скелеты полей, посчитанные один раз для списка записей. Списку, который ищут при каждом нажатии (доска, таблица),
 * индекс строится один раз на список (`useMemo` по записям), а на нажатие считается только запрос: без индекса каждое
 * нажатие заново гоняет нормализацию по всем полям всех записей.
 */
export type SearchIndex = Readonly<{ records: readonly Prepared[] }>;

export function searchIndex(records: readonly SearchFields[]): SearchIndex {
  return { records: records.map(prepare) };
}

/**
 * Уровни записей для одного запроса. `null` — запись не подходит. Пустой запрос (без букв и цифр) — у всех уровень 0:
 * фильтр не применяется.
 */
export function searchLevels(query: string, records: readonly SearchFields[]): (SearchLevel | null)[] {
  return searchLevelsIn(query, searchIndex(records));
}

/** То же по готовому индексу (`searchIndex`). */
export function searchLevelsIn(query: string, index: SearchIndex): (SearchLevel | null)[] {
  const prepared = index.records;
  const key = searchKey(query);
  if (!key) return prepared.map(() => SEARCH_LEVEL.exact);
  const tokens = key.split(" ");
  const perToken = prepared.map((record) => tokens.map((token) => tokenLevel(token, record)));
  // Опечатка — только для записей, где какое-то слово запроса не нашлось, и только для слов от четырёх знаков.
  const missing = new Set<string>();
  perToken.forEach((levels) => levels.forEach((level, index) => { if (level === null) missing.add(tokens[index]); }));
  const fuzzyHits = new Map<string, ReadonlySet<number>>();
  const candidates = perToken.flatMap((levels, index) => (levels.includes(null) ? [index] : []));
  if (candidates.length > 0) {
    const haystack = candidates.map((index) => prepared[index].text);
    for (const token of missing) {
      if (token.length < FUZZY_FROM) continue;
      const found = fuzzyEngine().filter(haystack, token) ?? [];
      fuzzyHits.set(token, new Set(found.map((position) => candidates[position])));
    }
  }
  return prepared.map((record, index) => {
    if (record.whole.includes(key)) return SEARCH_LEVEL.exact;
    let worst: SearchLevel = SEARCH_LEVEL.prefix;
    for (const [position, level] of perToken[index].entries()) {
      const resolved = level ?? (fuzzyHits.get(tokens[position])?.has(index) ? SEARCH_LEVEL.fuzzy : null);
      if (resolved === null) return null;
      if (resolved > worst) worst = resolved;
    }
    return worst;
  });
}

/** Уровень совпадения одной записи (поля в любом порядке) или null. Пустой запрос — 0. */
export function searchLevel(query: string, ...fields: SearchFields): SearchLevel | null {
  return searchLevels(query, [fields])[0];
}

/** Подходит ли запись под запрос. Пустой запрос подходит всем. */
export function matchesQuery(query: string, ...fields: SearchFields): boolean {
  return searchLevel(query, ...fields) !== null;
}

/** Есть ли в запросе что искать (буквы или цифры). */
export function hasSearchText(query: string): boolean {
  return searchKey(query) !== "";
}

/** Записи, подходящие под запрос, в прежнем порядке (доска, таблица со своей сортировкой). Пустой запрос — все. */
export function filterBySearch<T>(items: readonly T[], query: string, fields: (item: T) => SearchFields): T[] {
  const levels = searchLevels(query, items.map(fields));
  return items.filter((_, index) => levels[index] !== null);
}

/**
 * Отбор для списка, который ищут при каждом нажатии: поля записей приводятся к скелету один раз (здесь), а возвращённая
 * функция на каждый запрос считает только его. Пустой запрос — весь список (тот же массив).
 */
export function searchFilter<T>(items: readonly T[], fields: (item: T) => SearchFields): (query: string) => readonly T[] {
  let index: SearchIndex | null = null;
  return (query) => {
    if (!hasSearchText(query)) return items;
    index ??= searchIndex(items.map(fields));
    const levels = searchLevelsIn(query, index);
    return items.filter((_, position) => levels[position] !== null);
  };
}

/** Записи, подходящие под запрос, лучшие сверху: целиком, начало слова, подстрока, опечатка; внутри уровня — прежний порядок. */
export function rankBySearch<T>(items: readonly T[], query: string, fields: (item: T) => SearchFields): T[] {
  const levels = searchLevels(query, items.map(fields));
  return items
    .map((item, index) => ({ item, index, level: levels[index] }))
    .filter((entry): entry is { item: T; index: number; level: SearchLevel } => entry.level !== null)
    .sort((a, b) => a.level - b.level || a.index - b.index)
    .map((entry) => entry.item);
}
