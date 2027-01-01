import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { parseInstitutionGeography } from "../src/lib/catalog-geography.ts";
import { UNIVERSITY_LEVELS, parseUniversityContent } from "../src/lib/platform-university-catalog.ts";
import { listItemProgramCount, parseUniversityListRead, preparationUniversityPage, universityListItem } from "../src/lib/university-list-item.ts";
import { sortCatalogueRows } from "../src/lib/v3/university-view.ts";

/**
 * Лёгкая строка каталога (миграция 364): список, страны, страна и город сортируют и считают по ней то же, что прежде по
 * полной карточке. Здесь: проекция из полной карточки, разбор ответа `staff_university_catalog_rows_v1` (лишние ключи SQL
 * не мешают) и равенство числа программ и порядка по лёгкой и по полной карточке. SQL-сторона (что база отдаёт
 * ту же проекцию) — `supabase/tests/platform_university_catalog_speed.sql`.
 */

const ORG = "2b527337-3dfe-4c00-b9f5-00000000a364";
const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));
const TEMPLATES = ["china", "malaysia", "europe", "turkey", "international", "other"]
  .flatMap((name) => read(`src/lib/server/university-catalog-reviewed-${name}.json`))
  .map((entry, index) => ({ id: `57ce9b97-43fb-4563-9c61-${String(index + 1).padStart(12, "0")}`, version: 1, publishedAt: "2026-11-10T08:00:00.123456+00:00", content: parseUniversityContent(entry.content) }));

let sequence = 0;
const intake = (fields = {}) => ({
  label: "Набор", startDate: null, startMonth: null, applicationDeadline: null, deadlineTime: null, timezone: "Asia/Shanghai",
  status: "open", note: "", sourceUrl: "https://example.org/intake", verifiedOn: "2026-11-01", ...fields,
});
function card(name, programs) {
  sequence += 1;
  return {
    id: `36400000-0000-4000-8000-${String(sequence).padStart(12, "0")}`, version: 2, publishedAt: "2026-11-10T08:00:00+00:00",
    content: {
      name, country: "CN", city: null, overview: "Описание.", websiteUrl: "https://example.org", sourceUrl: "https://example.org/source",
      verifiedOn: "2026-11-01", notes: "", photoKey: null,
      programs: programs.map(([id, level, intakes]) => ({ id, title: `Программа ${id}`, level, duration: null, language: null, summary: "Кратко.", sourceUrl: "https://example.org/p", intakes })),
    },
  };
}
// Сроки вокруг «сейчас» в разных поясах, все статусы, граница минуты, равные даты и программы без наборов.
const SYNTHETIC = [
  card("Альфа", [["a", "bachelor", [intake({ applicationDeadline: "2026-11-21", deadlineTime: "23:59" }), intake({ status: "closed", applicationDeadline: "2026-11-20" })]],
    ["b", "master", [intake({ status: "announced", applicationDeadline: "2026-12-01", timezone: "Europe/Istanbul" })]]]),
  card("Бета", [["x", "bachelor", [intake({ applicationDeadline: "2026-11-20", deadlineTime: "12:00", timezone: "Asia/Kuala_Lumpur" })]],
    ["y", "bachelor", [intake({ status: "unknown", applicationDeadline: "2026-11-25" }), intake({ applicationDeadline: "2026-11-25", timezone: "UTC" })]],
    ["z", "language", []]]),
  card("Гамма", [["p", "doctorate", [intake({ status: "needs_reconfirmation", applicationDeadline: "2026-11-22" }), intake({ applicationDeadline: null })]]]),
  card("Дельта", [["m", "master", [intake({ applicationDeadline: "2026-11-30" })]], ["n", "master", [intake({ applicationDeadline: "2026-11-30", timezone: "Asia/Tokyo" })]],
    ["o", "foundation", [intake({ applicationDeadline: "2026-11-24", verifiedOn: "2026-11-25" })]]]),
];
const LEVELS = ["", ...UNIVERSITY_LEVELS];
/** Строки каталога под уровень — как их собирает `browseCatalogue`. */
const rowsOf = (items, level) => items.map((university) => ({ university, city: null, programs: listItemProgramCount(university, level) }));

test("projection: counts by level, no long texts and no intakes", () => {
  const item = universityListItem(SYNTHETIC[0]);
  assert.deepEqual(item.levels, { bachelor: 1, master: 1 });
  assert.deepEqual(Object.keys(item.content).sort(), ["city", "country", "name", "photoKey", "verifiedOn"]);
  assert.doesNotMatch(JSON.stringify(item), /Описание|Кратко|example\.org\/p"|intake|Intake|deadline/u, "no overview, summary, programme link or intakes");
});

test("parse: what the projection produces is accepted unchanged, for every reviewed template and the synthetic cards", () => {
  const items = [...TEMPLATES, ...SYNTHETIC].map(universityListItem);
  // Through JSON, as PostgREST delivers it.
  const answer = JSON.parse(JSON.stringify({ organizationId: ORG, complete: true, items }));
  assert.deepEqual(parseUniversityListRead(answer, ORG), { complete: true, items });
  assert.deepEqual(parseUniversityListRead({ organizationId: ORG, complete: false, items: [] }, ORG), { complete: false });
});

test("parse: unknown extra keys are ignored, as the old SQL still sends deadlinePrograms", () => {
  const good = JSON.parse(JSON.stringify(universityListItem(SYNTHETIC[1])));
  const withExtras = { ...good, deadlinePrograms: [{ id: "a", level: "bachelor", title: "x", intakes: [] }], newColumn: 1, content: { ...good.content, overview: "x" } };
  const read = parseUniversityListRead({ organizationId: ORG, complete: true, items: [withExtras] }, ORG);
  assert.deepEqual(read, { complete: true, items: [universityListItem(SYNTHETIC[1])] });
  assert.equal("deadlinePrograms" in read.items[0], false);
});

test("languages of teaching (495): counted by level from the card; a database without them or a broken list is «not known», not a failed read", () => {
  const full = card("Языки", [["a", "bachelor", []], ["b", "bachelor", []], ["c", "master", []], ["d", "master", []]]);
  full.content.programs[0].language = "Английский"; full.content.programs[1].language = "Английский"; full.content.programs[2].language = "Китайский";
  const item = universityListItem(full);
  assert.deepEqual(item.languages, [{ level: "bachelor", language: "Английский", count: 2 }, { level: "master", language: "Китайский", count: 1 }], "a programme without a language is not in the list");
  const answer = (languages) => {
    const row = JSON.parse(JSON.stringify(item));
    if (languages === undefined) delete row.languages; else row.languages = languages;
    return parseUniversityListRead({ organizationId: ORG, complete: true, items: [row] }, ORG)?.items[0].languages;
  };
  assert.deepEqual(answer(item.languages), item.languages);
  assert.deepEqual(answer([]), [], "no programme names its language");
  assert.equal(answer(undefined), null, "a database before 495: the catalogue still opens");
  for (const broken of ["Английский", [{ level: "phd", language: "Английский", count: 1 }], [{ level: "bachelor", language: "Английский", count: 0 }], [{ level: "bachelor", count: 1 }]]) {
    assert.equal(answer(broken), null, JSON.stringify(broken));
  }
});

test("parse: a wrong answer is a failed read, not a shorter catalogue", () => {
  const good = JSON.parse(JSON.stringify(universityListItem(SYNTHETIC[1])));
  const answer = (items, extra = {}) => ({ organizationId: ORG, complete: true, items, ...extra });
  const broken = (change) => { const copy = structuredClone(good); change(copy); return answer([copy]); };
  const cases = {
    "another organization": answer([good], { organizationId: "2b527337-3dfe-4c00-b9f5-00000000b364" }),
    "extra envelope key": answer([good], { nextOffset: null }),
    "incomplete with rows": { organizationId: ORG, complete: false, items: [good] },
    "over the limit": answer(Array.from({ length: 1201 }, () => good)),
    "duplicate id": answer([good, good]),
    "control character": broken((row) => { row.content.name = "Бета\u0007"; }),
    "lower-case country": broken((row) => { row.content.country = "cn"; }),
    "unknown photo key": broken((row) => { row.content.photoKey = "not-a-photo"; }),
    "unknown level": broken((row) => { row.levels.phd = 1; }),
    "zero count": broken((row) => { row.levels.language = 0; }),
    "no programmes": broken((row) => { row.levels = {}; }),
    "missing content key": broken((row) => { delete row.content.city; }),
  };
  for (const [name, value] of Object.entries(cases)) assert.equal(parseUniversityListRead(value, ORG), null, name);
});

test("the programme count and the order are the same from the light row and from the full card", () => {
  const cards = [...TEMPLATES, ...SYNTHETIC];
  const collator = new Intl.Collator("ru", { sensitivity: "base", numeric: true });
  for (const level of LEVELS) {
    for (const full of cards) {
      assert.equal(listItemProgramCount(universityListItem(full), level), level ? full.content.programs.filter((program) => program.level === level).length : full.content.programs.length);
    }
    const sorted = sortCatalogueRows(rowsOf(cards.map(universityListItem), level)).map((row) => row.university.id);
    const reference = cards.map((full) => ({ id: full.id, name: full.content.name }))
      .sort((a, b) => collator.compare(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((row) => row.id);
    assert.deepEqual(sorted, reference, `order ${level || "all"}`);
  }
  assert.equal(listItemProgramCount(universityListItem(SYNTHETIC[1]), ""), 3);
});

test("narrow card geography: one institution, its own costs and the cities of its country only", () => {
  const id = "36400000-0000-4000-8000-000000000701";
  const countries = [["CN", "Китай"], ["MY", "Малайзия"], ["AE", "ОАЭ"], ["TR", "Турция"], ["IT", "Италия"], ["CZ", "Чехия"], ["PL", "Польша"], ["AT", "Австрия"], ["DE", "Германия"]]
    .map(([code, nameRu]) => ({ code, nameRu, nameKy: nameRu, nameEn: code, photo: null, summaryRu: null, summaryKy: null, kyReview: "pending" }));
  const city = (key, country) => ({ key, country, nameRu: key, nameKy: key, nameEn: key, lat: null, lng: null, photo: null, summaryRu: null, summaryKy: null,
    factRu: null, factKy: null, factSourceUrl: null, factVerifiedOn: null, kyReview: "pending", status: "draft", publishedAt: null, publishedVia: null,
    reviewedByName: null, complete: false, version: 1, updatedAt: "2026-11-10T08:00:00+00:00", institutionCount: 1 });
  const cost = (institutionId) => ({ id: "36400000-0000-4000-8000-000000000801", institutionId, programId: null, studyLevel: null, teachingLanguage: null,
    costKind: "tuition", period: "year", amountMinMinor: 100, amountMaxMinor: null, currency: "CNY", exponent: 2, academicYear: null, noteRu: null, noteKy: null,
    sourceKind: "official", sourceName: "Сайт", sourceUrl: "https://example.org/fees", verifiedOn: "2026-11-01", confirmedAt: null, confirmedOn: null,
    confirmationReason: null, confirmedByName: null, status: "published", publishedAt: null, version: 1, importKey: null, createdAt: "x", updatedAt: "y" });
  const institution = { id, name: "Альфа", country: "CN", cityLabel: null, published: true, cityKey: "alpha-city", assignedVia: "migration", assignedAt: null };
  const answer = (extra) => ({ countries, cities: [city("alpha-city", "CN")], institutions: [institution], costs: [cost(id)], fxRates: [], ...extra });
  assert.ok(parseInstitutionGeography(answer({}), id));
  assert.ok(parseInstitutionGeography(answer({ institutions: [], cities: [], costs: [cost(id)] }), id), "an institution outside the six countries keeps its costs");
  assert.equal(parseInstitutionGeography(answer({ costs: [cost("36400000-0000-4000-8000-000000000702")] }), id), null, "another institution's cost");
  assert.equal(parseInstitutionGeography(answer({ institutions: [institution, { ...institution, id: "36400000-0000-4000-8000-000000000702" }] }), id), null, "two institutions");
  assert.equal(parseInstitutionGeography(answer({ institutions: [{ ...institution, id: "36400000-0000-4000-8000-000000000702" }] }), id), null, "another institution");
  assert.equal(parseInstitutionGeography(answer({ cities: [city("alpha-city", "CN"), city("kl", "MY")] }), id), null, "a city of another country");
  assert.equal(parseInstitutionGeography(answer({ institutions: [], cities: [city("alpha-city", "CN")] }), id), null, "cities without the institution");
});

test("«Порядок» в адресе сортирует весь прочитанный каталог: по названию А→Я и по числу программ уровня (25.11.2026)", async () => {
  const { parseUniversityFilters } = await import("../src/lib/platform-university-catalog.ts");
  const items = TEMPLATES.map(universityListItem);
  const collator = new Intl.Collator("ru", { sensitivity: "base", numeric: true });
  const byName = sortCatalogueRows(rowsOf(items, ""), "name").map((row) => row.university.content.name);
  assert.deepEqual(byName, [...byName].sort((a, b) => collator.compare(a, b)), "по названию — весь каталог, не страница");
  assert.equal(byName.length, items.length);
  for (const level of ["", "bachelor"]) {
    const counts = sortCatalogueRows(rowsOf(items, level), "programs").map((row) => row.programs);
    assert.deepEqual(counts, [...counts].sort((a, b) => b - a), `больше программ выше (${level || "все уровни"})`);
  }
  assert.deepEqual(sortCatalogueRows(rowsOf(items, "")).map((row) => row.university.id), sortCatalogueRows(rowsOf(items, ""), "name").map((row) => row.university.id), "без sort — по названию");
  assert.equal(parseUniversityFilters({ sort: "name" })?.sort, "name");
  assert.equal(parseUniversityFilters({ sort: "programs", level: "master" })?.sort, "programs");
  assert.equal(parseUniversityFilters({ sort: "deadline" }), null, "порядок по умолчанию в адрес не пишется");
  assert.equal(parseUniversityFilters({ sort: "zzz" }), null);
  assert.equal("sort" in (parseUniversityFilters({}) ?? {}), false);
});

test("the «Вуз из каталога» window lists the case country first, 30 per page, otherwise in catalogue order", () => {
  const item = (n, country) => ({ id: `u-${n}`, version: 1, publishedAt: "2026-11-10T08:00:00+00:00",
    content: { name: `Вуз ${n}`, country, city: null, verifiedOn: "2026-11-01", photoKey: null }, levels: [], languages: [] });
  const catalogue = [item(0, "KZ"), item(1, "CN"), item(2, "MY"), item(3, "CN")];
  assert.deepEqual(preparationUniversityPage(catalogue, "CN", 0).items.map((row) => row.id), ["u-1", "u-3", "u-0", "u-2"]);
  assert.deepEqual(preparationUniversityPage(catalogue, null, 0).items.map((row) => row.id), ["u-0", "u-1", "u-2", "u-3"]);
  assert.deepEqual(preparationUniversityPage(catalogue, "CN", 0).items[0], { id: "u-1", name: "Вуз 1", city: null, country: "CN" });
  const long = Array.from({ length: 35 }, (_, n) => item(n, n % 2 ? "CN" : "MY"));
  const first = preparationUniversityPage(long, "CN", 0);
  assert.equal(first.items.length, 30);
  assert.equal(first.nextOffset, 30);
  assert.ok(first.items.slice(0, 17).every((row) => row.country === "CN") && first.items[17].country === "MY");
  const second = preparationUniversityPage(long, "CN", first.nextOffset);
  assert.equal(second.items.length, 5);
  assert.equal(second.nextOffset, null);
  assert.equal(new Set([...first.items, ...second.items].map((row) => row.id)).size, 35, "no university is repeated or lost between pages");
});
