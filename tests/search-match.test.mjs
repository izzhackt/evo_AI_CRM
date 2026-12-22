import assert from "node:assert/strict";
import test from "node:test";

import { replaceSearchParam } from "../src/lib/live-search-url.ts";
import { filterBySearch, matchesQuery, rankBySearch, searchFilter, searchKey, searchLevel, SEARCH_LEVEL } from "../src/lib/search-match.ts";
import { admissionsBoardStudentTotal, admissionsCaseFilter, admissionsCaseSearchFields, admissionsStudentsWord, filterAdmissionsCases } from "../src/lib/v3/admissions-board-search.ts";
import { matchesSearch, searchUniversities } from "../src/lib/portal/university-search.ts";

// Выдуманные записи: имя, куратор, страна, вуз.
const people = [
  ["Aivar Tokonov", "Умут", "Китай", "Zhejiang University"],
  ["Азимбек Сыдыков", "Абдылда", "Малайзия", "UCSI University"],
  ["Алёна Ким", null, "Китай", null],
  ["Али Осмонов", "Умут", "Турция", null],
  ["Асель Бакирова", "Абдылда", "Малайзия", "Taylor's University"],
  ["Эльмира Жумабаева", "Умут", "Турция", "Boğaziçi Üniversitesi"],
];
const names = (query) => filterBySearch(people, query, (person) => person).map((person) => person[0]);

test("Latin and Cyrillic spellings find each other in both directions", () => {
  assert.deepEqual(names("Айвар"), ["Aivar Tokonov"]);
  assert.deepEqual(names("aivar"), ["Aivar Tokonov"]);
  assert.deepEqual(names("Azimbek"), ["Азимбек Сыдыков"]);
  assert.deepEqual(names("Zhumabaeva"), ["Эльмира Жумабаева"]);
  assert.equal(searchKey("Айбек"), searchKey("Aybek"));
  assert.equal(searchKey("Хасан"), searchKey("Khasan"));
  // Кыргызские буквы ө ү ң сводятся к o u n.
  assert.equal(searchKey("Өмүрбек Аңсар"), searchKey("Omurbek Ansar"));
});

test("case and ё/е do not matter", () => {
  assert.deepEqual(names("алена"), ["Алёна Ким"]);
  assert.deepEqual(names("АЛЁНА"), ["Алёна Ким"]);
  assert.ok(matchesQuery("Семён", "семен"));
});

test("a typo of one letter still finds the person, from four letters", () => {
  assert.deepEqual(names("Азимбекк"), ["Азимбек Сыдыков"]);
  assert.deepEqual(names("Азимбке"), ["Азимбек Сыдыков"]);
  assert.equal(searchLevel("Азимбке", "Азимбек Сыдыков"), SEARCH_LEVEL.fuzzy);
  assert.deepEqual(names("Акивар"), ["Aivar Tokonov"]);
});

test("one or two letters match only word starts (and substrings from two), never typos", () => {
  // Одна буква — только начала слов: у «Эльмиры» ни одно слово не начинается на «а».
  assert.deepEqual(names("а"), ["Aivar Tokonov", "Азимбек Сыдыков", "Алёна Ким", "Али Осмонов", "Асель Бакирова"]);
  assert.deepEqual(names("ас"), ["Асель Бакирова"]);
  assert.deepEqual(names("зз"), []);
  // Три буквы — ещё без опечаток: «али» не находит «Асель» через «Taylor's».
  assert.deepEqual(names("али"), ["Али Осмонов"]);
  assert.deepEqual(names("юю"), []);
});

test("every word of the query may hit a different field: curator, country, university", () => {
  assert.deepEqual(names("Абдылда"), ["Азимбек Сыдыков", "Асель Бакирова"]);
  assert.deepEqual(names("малайзия"), ["Азимбек Сыдыков", "Асель Бакирова"]);
  assert.deepEqual(names("taylor"), ["Асель Бакирова"]);
  assert.deepEqual(names("bogazici"), ["Эльмира Жумабаева"]);
  assert.deepEqual(names("айвар китай"), ["Aivar Tokonov"]);
  assert.deepEqual(names("айвар турция"), []);
});

test("an empty query keeps everything; ranking puts exact and prefix before substring and typo", () => {
  assert.equal(names("   ").length, people.length);
  assert.equal(names("—").length, people.length);
  const items = ["Ivanova Aliya", "Ali", "Kalinina", "Alina"];
  assert.deepEqual(rankBySearch(items, "али", (item) => [item]), ["Ali", "Ivanova Aliya", "Alina", "Kalinina"]);
});

test("the admissions board searches student, curator, country word and university of a case", () => {
  const row = (studentDisplayName, currentCuratorDisplayName, targetCountry, primaryInstitutionName) =>
    ({ studentDisplayName, currentCuratorDisplayName, targetCountry, primaryInstitutionName });
  const rows = [row("Aivar Tokonov", "Умут Асанов", "CN", "Zhejiang University"), row("Асель Бакирова", "Абдылда", "MY", null)];
  const found = (query) => filterAdmissionsCases(rows, query).map((item) => item.studentDisplayName);
  assert.deepEqual(found("Айвар"), ["Aivar Tokonov"]);
  assert.deepEqual(found("китай"), ["Aivar Tokonov"]);
  assert.deepEqual(found("малайз"), ["Асель Бакирова"]);
  assert.deepEqual(found("умут"), ["Aivar Tokonov"]);
  assert.deepEqual(found("zhejiang"), ["Aivar Tokonov"]);
  assert.deepEqual(found(""), ["Aivar Tokonov", "Асель Бакирова"]);
  assert.ok(admissionsCaseSearchFields(rows[0]).includes("Zhejiang University"));
});

test("the admissions board total counts every matching case under search, with Russian plural forms", () => {
  const row = (studentDisplayName, currentCuratorDisplayName, targetCountry, primaryInstitutionName) =>
    ({ studentDisplayName, currentCuratorDisplayName, targetCountry, primaryInstitutionName });
  const rows = [
    row("Aivar Tokonov", "Умут Асанов", "CN", "Zhejiang University"),
    row("Асель Бакирова", "Абдылда", "MY", null),
    row("Айжан Примерова", "Умут Асанов", "CN", "Пекинский университет"),
  ];
  assert.equal(admissionsBoardStudentTotal(rows, "", false), 3);
  assert.equal(admissionsBoardStudentTotal(rows, "китай", false), 2);
  assert.equal(admissionsBoardStudentTotal(rows, "Айжан", false), 1);
  assert.equal(admissionsBoardStudentTotal(rows, "нет такого", false), 0);
  assert.equal(admissionsBoardStudentTotal(rows, "", true), null, "усечённое чтение не выдаёт частичное число за общее");
  assert.equal(admissionsStudentsWord(1), "студент");
  assert.equal(admissionsStudentsWord(2), "студента");
  assert.equal(admissionsStudentsWord(5), "студентов");
  assert.equal(admissionsStudentsWord(21), "студент");
  assert.equal(admissionsStudentsWord(11), "студентов");
  assert.equal(admissionsStudentsWord(0), "студентов");
});

test("student university search keeps its rules: empty finds nothing, diacritics and apostrophes fold", () => {
  const items = [{ name: "Boğaziçi University", search: "Стамбул Турция" }, { name: "Xi’an Jiaotong University", search: "Сиань Китай" }];
  assert.deepEqual(searchUniversities(items, ""), []);
  assert.deepEqual(searchUniversities(items, "bogazici").map((item) => item.name), ["Boğaziçi University"]);
  assert.deepEqual(searchUniversities(items, "Xi'an").map((item) => item.name), ["Xi’an Jiaotong University"]);
  assert.deepEqual(searchUniversities(items, "стамбул").map((item) => item.name), ["Boğaziçi University"]);
  assert.equal(matchesSearch("Universiti Malaya", ""), false);
  assert.equal(matchesSearch("Universiti Malaya", "малая"), true);
});

test("a run of one letter is not shortened into a one-letter query", () => {
  assert.notEqual(searchKey("zzz").length, 1);
  assert.deepEqual(filterBySearch(["Zayed University", "Zhejiang University"], "zzz", (item) => [item]), []);
});

test("different sounds stay apart: «хен» is not «Чен», «шан» is not «хан»; short queries stay at word starts", () => {
  assert.equal(matchesQuery("хен", "Чен Ли"), false);
  assert.equal(matchesQuery("хан", "Шан Юй"), false);
  assert.ok(matchesQuery("Чен", "Chen Li"));
  assert.ok(matchesQuery("Саша", "Sasha"));
  assert.ok(matchesQuery("Александр", "Alexander"));
  // Kyrgyz «сх» and both Latin spellings meet.
  assert.ok(matchesQuery("Исхак", "Ishak"));
  assert.ok(matchesQuery("Ishak", "Исхак"));
  assert.ok(matchesQuery("Iskhak", "Исхак"));
  // Две буквы — только начало слова: «ел» не находит «Асель».
  assert.equal(matchesQuery("ел", "Асель Бакирова"), false);
  assert.ok(matchesQuery("сел", "Асель Бакирова"));
});

test("a board filter reads each row's fields once, however many letters are typed, and finds what filterBySearch finds", () => {
  let reads = 0;
  const filter = searchFilter(people, (person) => { reads += 1; return person; });
  // Пустой запрос — тот же список, поля не читаются.
  assert.equal(filter(""), people);
  assert.equal(reads, 0);
  // С опечаткой («aivr», «Bakirva») — ветка uFuzzy, где позиции кандидатов сводятся к записям.
  for (const query of ["a", "ai", "aiv", "aiva", "aivar", "aivr", "Bakirva", "Айвар", "малайз", "Zhumabaeva", "Ахмед"]) {
    assert.deepEqual(filter(query), filterBySearch(people, query, (person) => person), query);
  }
  assert.equal(reads, people.length);
  const row = (studentDisplayName, targetCountry) => ({ studentDisplayName, currentCuratorDisplayName: null, targetCountry, primaryInstitutionName: null });
  const cases = [row("Aivar Tokonov", "CN"), row("Асель Бакирова", "MY")];
  assert.deepEqual(admissionsCaseFilter(cases)("китай"), [cases[0]]);
});

/**
 * Next.js App Router подменяет `history.replaceState`: вызов со своим состоянием (метка `__NA`) он считает внутренним и в
 * `useSearchParams` не передаёт, с чужим — переносит свои поля и обновляет адрес маршрутизатора. Здесь — та же развилка.
 */
function nextHistory(href) {
  const url = new URL(href);
  const location = { href: url.href, pathname: url.pathname, search: url.search, hash: url.hash };
  const routerUrls = [];
  const history = {
    state: { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: {} },
    replaceState(data, _unused, next) {
      const moved = new URL(next, location.href);
      Object.assign(location, { href: moved.href, pathname: moved.pathname, search: moved.search, hash: moved.hash });
      if (data?.__NA || data?._N) return;
      routerUrls.push(`${moved.pathname}${moved.search}${moved.hash}`);
    },
  };
  return { location, history, routerUrls };
}

test("the board search query reaches useSearchParams in Next.js: the address keeps other filters, clearing removes q", () => {
  const page = nextHistory("https://crm.example/admissions-pipeline?tab=visa&country=MY");
  replaceSearchParam("q", " aiv ", page.location, page.history);
  assert.deepEqual(page.routerUrls, ["/admissions-pipeline?tab=visa&country=MY&q=aiv"]);
  // Тот же адрес — второго вызова нет.
  replaceSearchParam("q", "aiv", page.location, page.history);
  assert.equal(page.routerUrls.length, 1);
  replaceSearchParam("q", "", page.location, page.history);
  assert.deepEqual(page.routerUrls.at(-1), "/admissions-pipeline?tab=visa&country=MY");
});
