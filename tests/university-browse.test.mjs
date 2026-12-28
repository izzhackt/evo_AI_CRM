import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { UNIVERSITY_LEVELS, parseUniversityContent } from "../src/lib/platform-university-catalog.ts";
import { STUDY_COUNTRY_CODES } from "../src/lib/study-countries.ts";
import { universityListItem } from "../src/lib/university-list-item.ts";
import { isTeachingLanguage, teachingLanguageCodes, teachingLanguageLabel } from "../src/lib/university-teaching-languages.ts";
import { browseCatalogue, parseUniversityChoice } from "../src/lib/v3/university-browse.ts";

/**
 * Фильтры каталога «Университетов» (28.12.2026): страна, город, уровень и язык обучения вместе. Проверяется обещание меню —
 * число у варианта равно числу вузов, которое он покажет, — на проверенном каталоге репозитория (публичные сведения) и на
 * выдуманных карточках. SQL-сторона языков — `supabase/tests/platform_university_catalog_languages.sql`.
 */
const TEMPLATES = ["china", "malaysia", "europe", "turkey", "international", "other"]
  .flatMap((name) => JSON.parse(readFileSync(new URL(`../src/lib/server/university-catalog-reviewed-${name}.json`, import.meta.url), "utf8")))
  .map((entry, index) => universityListItem({ id: `57ce9b97-43fb-4563-9c61-${String(index + 1).padStart(12, "0")}`, version: 1, publishedAt: "2026-11-10T08:00:00+00:00", content: parseUniversityContent(entry.content) }));
const names = new Intl.DisplayNames(["ru"], { type: "region" });
const browse = (params, items = TEMPLATES, directory = null) => browseCatalogue(items, parseUniversityChoice(params) ?? assert.fail(JSON.stringify(params)), directory, (code) => names.of(code));

let sequence = 0;
function card(name, country, city, programs) {
  sequence += 1;
  return universityListItem({
    id: `49200000-0000-4000-8000-${String(sequence).padStart(12, "0")}`, version: 1, publishedAt: "2026-12-28T08:00:00+00:00",
    content: { name, country, city, overview: "Описание.", websiteUrl: "https://example.org", sourceUrl: "https://example.org/s", verifiedOn: "2026-12-01", notes: "", photoKey: null,
      programs: programs.map(([level, language], index) => ({ id: `p-${index}`, title: `Программа ${index + 1}`, level, language, duration: null, summary: "Кратко.", sourceUrl: "https://example.org/p", intakes: [] })) },
  });
}
const found = (result) => result.rows.map((row) => row.university.content.name);

test("address: only known filters, one value each; a city is a key, a language is a code — the label is never an address", () => {
  assert.deepEqual(parseUniversityChoice({}), { query: "", country: "", level: "", offset: 0, city: "", language: "" });
  assert.deepEqual(parseUniversityChoice({ country: "CN", city: "shanghai", level: "bachelor", language: "en", sort: "programs", offset: "24" }),
    { query: "", country: "CN", level: "bachelor", offset: 24, sort: "programs", city: "shanghai", language: "en" });
  assert.equal(parseUniversityChoice({ city: "~" })?.city, "~", "«Город не указан»");
  for (const wrong of [{ language: "Английский" }, { language: "xx" }, { language: ["en", "zh"] }, { city: "Shanghai!" }, { city: ["a", "b"] }, { country: "china" }, { level: "phd" }, { offset: "-1" }, { page: "2" }]) {
    assert.equal(parseUniversityChoice(wrong), null, JSON.stringify(wrong));
  }
});

test("language of teaching: codes from the words of the cards; an entry requirement and an unknown language are not guessed", () => {
  assert.deepEqual(teachingLanguageCodes("Английский"), ["en"]);
  assert.deepEqual(teachingLanguageCodes("Английский или китайский — по потоку"), ["en", "zh"]);
  assert.deepEqual(teachingLanguageCodes("Китайский; требуется английский"), ["zh"], "English is required for admission here, not taught in");
  assert.deepEqual(teachingLanguageCodes("Английский — 100%"), ["en"]);
  assert.deepEqual(teachingLanguageCodes("Уточняется"), []);
  assert.equal(teachingLanguageLabel("en"), "Английский");
  assert.equal(teachingLanguageLabel("xx"), "", "an unknown code never reaches the screen");
  const texts = new Set(TEMPLATES.flatMap((item) => item.languages.map((row) => row.language)));
  assert.ok(texts.size > 10, `the reviewed catalogue names languages in many ways: ${texts.size}`);
  for (const text of texts) {
    const codes = teachingLanguageCodes(text);
    assert.ok(codes.length > 0, `no language recognised in «${text}»`);
    assert.ok(codes.every((code) => isTeachingLanguage(code) && teachingLanguageLabel(code)), text);
  }
});

test("every menu keeps its promise: the number beside an option is the number of universities it shows", () => {
  const starts = [{}, { country: "CN" }, { country: "IT", level: "master" }, { language: "en" }, { country: "MY", level: "bachelor", language: "en" }, { q: "university", country: "CN", language: "zh" }];
  let checked = 0;
  for (const start of starts) {
    const menus = browse(start);
    // Смена страны сбрасывает город, поэтому здесь его нет ни в одном начале с вариантом страны.
    for (const [field, options] of [["country", menus.countries], ["city", menus.cities], ["level", menus.levels], ["language", menus.languages]]) {
      for (const option of options) {
        assert.ok(option.count > 0, "an option with nothing behind it is not offered");
        assert.equal(browse({ ...start, [field]: option.key }).rows.length, option.count, `${JSON.stringify(start)} + ${field}=${option.key}`);
        checked += 1;
      }
    }
  }
  assert.ok(checked > 200, `options checked: ${checked}`);
  const inCity = browse({ country: "CN", city: browse({ country: "CN" }).cities[0].key });
  assert.ok(inCity.rows.length > 0 && inCity.rows.length < browse({ country: "CN" }).rows.length);
  assert.deepEqual(inCity.countries, browse({ country: "CN" }).countries, "a chosen city does not shorten the country menu: another country drops the city");
});

test("level and language belong to the same programme", () => {
  const items = [
    card("Магистратура на китайском", "CN", "Шанхай", [["master", "Китайский"], ["bachelor", "Английский"]]),
    card("Магистратура на английском", "CN", "Шанхай", [["master", "Английский"], ["master", "Английский; требуется китайский"], ["bachelor", null]]),
  ];
  const result = browse({ level: "master", language: "en" }, items);
  assert.deepEqual(found(result), ["Магистратура на английском"]);
  assert.equal(result.rows[0].programs, 2, "the number on the card is about the chosen programmes only");
  assert.deepEqual(result.levels.map((row) => [row.key, row.count]), [["bachelor", 1], ["master", 1]]);
  assert.deepEqual(result.languages.map((row) => [row.label, row.count]), [["Английский", 1], ["Китайский", 1]]);
  assert.equal(browse({}, items).rows.find((row) => row.university.content.name === "Магистратура на английском").programs, 3, "without filters — all of them, also without a language");
});

test("cities: Russian names of the directory, the card's own words without it, «Город не указан» last; search finds the city and the country in Russian", () => {
  const items = [card("Alpha", "CN", "Shanghai", [["bachelor", null]]), card("Beta", "CN", null, [["bachelor", null]]), card("Gamma", "MY", "Пенанг", [["bachelor", null]])];
  const directory = { cities: [{ key: "shanghai", country: "CN", nameRu: "Шанхай", nameKy: "Шанхай", nameEn: "Shanghai" }], institutions: [{ id: items[0].id, cityKey: "shanghai" }] };
  assert.deepEqual(browse({ country: "CN" }, items, directory).cities.map((city) => [city.key, city.label, city.count]), [["shanghai", "Шанхай", 1], ["~", "Город не указан", 1]]);
  assert.deepEqual(found(browse({ country: "CN", city: "shanghai" }, items, directory)), ["Alpha"]);
  assert.deepEqual(found(browse({ country: "CN", city: "~" }, items, directory)), ["Beta"]);
  assert.deepEqual(found(browse({ q: "шанхай" }, items, directory)), ["Alpha"]);
  assert.deepEqual(found(browse({ q: "малайзия" }, items, directory)), ["Gamma"]);
  assert.deepEqual(found(browse({ q: "shanghai" }, items, null)), ["Alpha"], "without the directory the city is the card's own words");
});

test("order: countries of the portal first, then the others by name; levels in their own order; languages by the number of universities", () => {
  const { countries, levels, languages, rows } = browse({});
  const listed = countries.map((country) => country.key), portal = listed.filter((code) => STUDY_COUNTRY_CODES.includes(code));
  assert.deepEqual(portal, STUDY_COUNTRY_CODES.filter((code) => listed.includes(code)));
  assert.deepEqual(listed.slice(0, portal.length), portal);
  assert.deepEqual(levels.map((level) => level.key), UNIVERSITY_LEVELS.filter((level) => levels.some((row) => row.key === level)));
  assert.deepEqual(languages.map((row) => row.count), languages.map((row) => row.count).sort((a, b) => b - a));
  const collator = new Intl.Collator("ru", { sensitivity: "base", numeric: true });
  assert.deepEqual(rows.map((row) => row.university.content.name), rows.map((row) => row.university.content.name).sort(collator.compare));
});

test("a database before 493 sends no languages: the menu is not offered, the other filters work", () => {
  const old = TEMPLATES.map((item) => ({ ...item, languages: null }));
  const result = browse({ country: "CN", level: "bachelor" }, old);
  assert.equal(result.languages, null);
  assert.equal(result.rows.length, browse({ country: "CN", level: "bachelor" }).rows.length);
});
