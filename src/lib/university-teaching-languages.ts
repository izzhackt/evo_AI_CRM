/**
 * Язык обучения из карточки вуза — кодом (ISO 639-1). В карточке он записан свободным текстом: «Английский», «Английский или
 * китайский — по потоку», «Китайский; требуется английский». Фильтр «Язык обучения» каталога сотрудников (28.12.2026) сравнивает
 * коды, а не текст. Незнакомый язык кода не получает: такая программа видна без фильтра и не угадывается.
 */
import { TEACHING_LANGUAGES } from "./catalog-geography.ts";

/** Названия — общие со строками стоимости; ниже — языки карточек остальных стран. */
const NAMES: Readonly<Record<string, string>> = {
  ...TEACHING_LANGUAGES, de: "немецкий", el: "греческий", es: "испанский", fr: "французский", ko: "корейский", pl: "польский",
};
const WORDS: readonly (readonly [code: string, word: RegExp])[] = [
  ["en", /англи|english/u], ["zh", /китайск|chinese|mandarin/u], ["ms", /малайск|malay/u], ["ar", /арабск|arabic/u], ["tr", /турецк|turkish/u],
  ["it", /итальянск|italian/u], ["cs", /чешск|czech/u], ["ru", /русск|russian/u], ["de", /немецк|german/u], ["el", /греческ|greek/u],
  ["es", /испанск|spanish/u], ["fr", /французск|french/u], ["ko", /корейск|korean/u], ["pl", /польск|polish/u],
];

/** На каких языках учат. Часть после «;» со словом «требуется» — условие приёма, а не язык обучения. */
export function teachingLanguageCodes(text: string): string[] {
  const taught = text.toLocaleLowerCase("ru").split(";").filter((part) => !part.includes("требу"));
  return WORDS.filter(([, word]) => taught.some((part) => word.test(part))).map(([code]) => code);
}

export function isTeachingLanguage(value: string): boolean {
  return Object.hasOwn(NAMES, value);
}

/** «Английский» — подпись варианта меню; незнакомый код — пустая строка, код на экран не попадает. */
export function teachingLanguageLabel(code: string): string {
  const name = isTeachingLanguage(code) ? NAMES[code] : "";
  return name && name[0].toLocaleUpperCase("ru") + name.slice(1);
}
