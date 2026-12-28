import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import {
  NO_CITY_LABEL,
  buildCampusPins,
  cityHref,
  compareByLocale,
  countryHref,
  groupByCity,
  groupCountryUniversities,
  hasNoQuery,
  labelCityKey,
  normalizeCityLabel,
  parseCountryView,
  parseGeoCityParam,
  parseGeoCountryCode,
  universityCityName,
  universityCityRef,
} from "../src/lib/university-geo-groups.ts";

// Синтетические данные: настоящих карточек и людей здесь нет.
let counter = 0;
const card = (name, city, photoKey = null) => ({ id: `id-${++counter}`, content: { name, city, photoKey } });
const names = (group) => group.items.map((item) => item.content.name);

test("города А→Я по локали, вузы внутри города А→Я, группа без города последняя", () => {
  const groups = groupCountryUniversities([
    card("Яблоко", "Шэньчжэнь"), card("Берёза", null), card("Альфа", "Ухань"), card("Ёлка", "Ухань"), card("абрикос", "Ухань"),
    card("Эльбрус", "Пекин"), card("Дуб", ""), card("Город", "  "), card("Вишня", "Пекин"),
  ], null);
  assert.deepEqual(groups.map((group) => group.label), ["Пекин", "Ухань", "Шэньчжэнь", NO_CITY_LABEL]);
  assert.equal(groups.at(-1).key, null);
  assert.deepEqual(names(groups[0]), ["Вишня", "Эльбрус"]);
  // Регистр не важен, «ё» стоит рядом с «е»: абрикос, Альфа, Ёлка.
  assert.deepEqual(names(groups[1]), ["абрикос", "Альфа", "Ёлка"]);
  assert.deepEqual(names(groups.at(-1)), ["Берёза", "Город", "Дуб"]);
});

test("каждый вуз ровно в одной группе, пустой вход даёт пустой список", () => {
  const items = [card("А", "Пекин"), card("Б", null), card("В", "пекин ")];
  const groups = groupCountryUniversities(items, null);
  assert.equal(groups.reduce((sum, group) => sum + group.items.length, 0), items.length);
  assert.equal(groups.length, 2, "«Пекин» и «пекин » одна группа");
  assert.deepEqual(groupCountryUniversities([], null), []);
});

test("только вузы без города: одна группа «Город не указан»", () => {
  const groups = groupCountryUniversities([card("Б", null), card("А", null)], null);
  assert.deepEqual(groups.map((group) => [group.key, group.label, names(group)]), [[null, NO_CITY_LABEL, ["А", "Б"]]]);
});

test("числа в названиях сравниваются по значению, порядок не зависит от входа", () => {
  const forward = [card("Колледж 10", "Город"), card("Колледж 2", "Город"), card("Колледж 1", "Город")];
  const one = groupCountryUniversities(forward, null)[0];
  const two = groupCountryUniversities([...forward].reverse(), null)[0];
  assert.deepEqual(names(one), ["Колледж 1", "Колледж 2", "Колледж 10"]);
  assert.deepEqual(names(two), names(one));
  assert.ok(compareByLocale("Zeta", "alpha") > 0 && compareByLocale("alpha", "Zeta") < 0);
  assert.equal(compareByLocale("Same", "Same"), 0);
});

test("подпись группы не зависит от порядка входа", () => {
  const a = groupByCity([{ n: "1", c: "Пекин" }, { n: "2", c: "пекин" }], (x) => ({ key: labelCityKey(x.c), label: x.c }), (x) => x.n);
  const b = groupByCity([{ n: "2", c: "пекин" }, { n: "1", c: "Пекин" }], (x) => ({ key: labelCityKey(x.c), label: x.c }), (x) => x.n);
  assert.equal(a[0].label, b[0].label);
});

test("нормализация подписи города", () => {
  assert.equal(normalizeCityLabel("  Куала   Лумпур "), "Куала Лумпур");
  assert.equal(normalizeCityLabel(""), null);
  assert.equal(normalizeCityLabel("   "), null);
  assert.equal(normalizeCityLabel(null), null);
  assert.equal(labelCityKey("Пекин"), "~пекин");
});

test("менеджер: город по ключу справочника, подпись по названию сливается с ним", () => {
  const directory = {
    cities: [{ key: "beijing", nameRu: "Пекин", nameEn: "Beijing" }, { key: "wuhan", nameRu: "Ухань", nameEn: "Wuhan" }],
    institutions: [],
  };
  const keyed = card("А", "Beijing");
  const byName = card("Б", "пекин");
  const linked = card("В", "Другое имя");
  directory.institutions.push({ id: linked.id, cityKey: "wuhan" }, { id: keyed.id, cityKey: null });
  assert.deepEqual(universityCityRef(linked, directory), { key: "wuhan", label: "Ухань" });
  assert.deepEqual(universityCityRef(keyed, directory), { key: "beijing", label: "Пекин" });
  assert.deepEqual(universityCityRef(byName, directory), { key: "beijing", label: "Пекин" });
  assert.deepEqual(universityCityRef(card("Г", "Чэнду"), directory), { key: "~чэнду", label: "Чэнду" });
  assert.equal(universityCityRef(card("Д", null), directory), null);
  // Без справочника только подпись карточки.
  assert.deepEqual(universityCityRef(keyed, null), { key: "~beijing", label: "Beijing" });
  const groups = groupCountryUniversities([keyed, byName, linked], directory);
  assert.deepEqual(groups.map((group) => [group.key, names(group)]), [["beijing", ["А", "Б"]], ["wuhan", ["В"]]]);
});

test("точки карты только у вузов с проверенной координатой, остальные считаются", () => {
  const geo = JSON.parse(readFileSync(new URL("../src/lib/university-geo-library.json", import.meta.url), "utf8"));
  const [known] = Object.keys(geo);
  const items = [
    { id: "a", name: "С точкой", photoKey: known },
    { id: "b", name: "Без ключа фото", photoKey: null },
    { id: "c", name: "Ключ без координаты", photoKey: "no-such-campus-key" },
    { id: "d", name: "Ключ прототипа", photoKey: "toString" },
  ];
  const { pins, missing } = buildCampusPins(items, (item) => `Город · ${item.name}`);
  assert.equal(missing, 3);
  assert.deepEqual(pins, [{ id: "a", name: "С точкой", place: "Город · С точкой", lat: geo[known].lat, lng: geo[known].lng }]);
  assert.deepEqual(buildCampusPins([], () => ""), { pins: [], missing: 0 });
});

test("код страны в адресе: две заглавные латинские буквы", () => {
  for (const ok of ["CN", "MY", "PL"]) assert.equal(parseGeoCountryCode(ok), ok);
  for (const bad of ["cn", "C", "CNN", "C1", "", " CN", "../", undefined, null, 1]) assert.equal(parseGeoCountryCode(bad), null, String(bad));
});

test("?view= страны: города по умолчанию, лишние параметры и неизвестные виды отклоняются", () => {
  assert.equal(parseCountryView({}), "cities");
  assert.equal(parseCountryView({ view: undefined }), "cities");
  for (const view of ["cities", "list", "map"]) assert.equal(parseCountryView({ view }), view);
  for (const bad of [{ view: "table" }, { view: "" }, { view: ["map", "list"] }, { view: "MAP" }, { q: "x" }, { view: "map", offset: "30" }]) {
    assert.equal(parseCountryView(bad), null, JSON.stringify(bad));
  }
  assert.equal(hasNoQuery({}), true);
  assert.equal(hasNoQuery({ a: undefined }), true);
  assert.equal(hasNoQuery({ a: "1" }), false);
});

test("город в адресе: ключ справочника, «~подпись», «~» и ничего другого", () => {
  assert.deepEqual(parseGeoCityParam("beijing"), { kind: "key", key: "beijing" });
  assert.deepEqual(parseGeoCityParam("kuala-lumpur"), { kind: "key", key: "kuala-lumpur" });
  assert.deepEqual(parseGeoCityParam("~"), { kind: "none", key: null });
  assert.deepEqual(parseGeoCityParam("~куала лумпур"), { kind: "label", key: "~куала лумпур" });
  for (const bad of ["", "Beijing", "bei jing", "-a", "a-", "a--b", "x", "~ ", "~a  b", "~\u0000", " ~a", "~a\n", undefined, null, 5, "a".repeat(65)]) {
    assert.equal(parseGeoCityParam(bad), undefined, JSON.stringify(bad));
  }
});

test("адреса страны и города", () => {
  assert.equal(countryHref("CN"), "/universities/country/CN");
  assert.equal(countryHref("CN", "cities"), "/universities/country/CN");
  assert.equal(countryHref("CN", "list"), "/universities/country/CN?view=list");
  assert.equal(countryHref("MY", "map"), "/universities/country/MY?view=map");
  assert.equal(cityHref("CN", "beijing"), "/universities/country/CN/beijing");
  assert.equal(cityHref("CN", null), "/universities/country/CN/~");
  assert.equal(cityHref("CN", "~куала лумпур"), "/universities/country/CN/~%D0%BA%D1%83%D0%B0%D0%BB%D0%B0%20%D0%BB%D1%83%D0%BC%D0%BF%D1%83%D1%80");
  // Адрес города разбирается обратно в тот же ключ.
  assert.equal(parseGeoCityParam(decodeURIComponent(cityHref("CN", "~куала лумпур").split("/").pop())).key, "~куала лумпур");
});

/* ------------------------------------------- ответ staff_catalog_geography_read_v1 (миграция 354) */

import { parseBrowseGeography, parseCountryPhotos } from "../src/lib/catalog-geography.ts";

const ORG = "35400000-0000-4000-8000-000000000001";
const LINK = "35400000-0000-4000-8000-000000000701";
const browseCity = (key, extra = {}) => ({
  key, country: "CN", nameRu: "Город", nameKy: "Город", nameEn: "City", lat: 30.2, lng: 120.1, summaryRu: "Текст",
  photo: { path: `geography/cities/cn-${key}-0123456789ab.jpg`, width: 1600, height: 900, author: "A", authorUrl: null, sourceName: "Pexels", sourceUrl: "https://www.pexels.com/photo/x-1/", license: "Pexels License", licenseUrl: null },
  ...extra,
});
const browse = (extra = {}) => ({ organizationId: ORG, cities: [browseCity("alpha-city")], institutions: [{ id: LINK, cityKey: "alpha-city" }], ...extra });

test("фото стран (493): свои берутся, лишний ключ и непонятная запись остальным не мешают, чужая организация — отказ", () => {
  const { photo } = browseCity("alpha-city");
  const answer = { organizationId: ORG, added: "later", countries: [{ code: "CN", photo, more: 1 }, { code: "MY", photo: { path: "x" } }, { code: "TR", photo: null }, null] };
  assert.deepEqual([...parseCountryPhotos(answer, ORG)], [["CN", photo]]);
  assert.equal(parseCountryPhotos({ organizationId: ORG, countries: [] }, ORG).size, 0);
  for (const bad of [null, [], { organizationId: ORG }, { ...answer, organizationId: LINK }]) assert.equal(parseCountryPhotos(bad, ORG), null, JSON.stringify(bad));
});

test("ответ чтения городов: точный набор ключей, своя организация, связи только с городами ответа", () => {
  const ok = parseBrowseGeography(browse(), ORG);
  assert.equal(ok.cities[0].photo.path, "geography/cities/cn-alpha-city-0123456789ab.jpg");
  assert.deepEqual(ok.institutions, [{ id: LINK, cityKey: "alpha-city" }]);
  assert.deepEqual(parseBrowseGeography({ ...browse(), cities: [], institutions: [] }, ORG), { cities: [], institutions: [] });
  assert.equal(parseBrowseGeography(browse(), "35400000-0000-4000-8000-000000000002"), null, "чужая организация");
  assert.equal(parseBrowseGeography({ ...browse(), extra: 1 }, ORG), null, "лишний ключ верхнего уровня");
  assert.equal(parseBrowseGeography({ ...browse(), cities: [{ ...browseCity("alpha-city"), kyReview: "done" }] }, ORG), null, "поле редактора не пропускается");
  assert.equal(parseBrowseGeography({ ...browse(), cities: [browseCity("alpha-city"), browseCity("alpha-city")] }, ORG), null, "ключ дважды");
  assert.equal(parseBrowseGeography({ ...browse(), institutions: [{ id: LINK, cityKey: "other-city" }] }, ORG), null, "связь с городом вне ответа");
  assert.equal(parseBrowseGeography({ ...browse(), institutions: [{ id: "not-a-uuid", cityKey: "alpha-city" }] }, ORG), null);
  assert.equal(parseBrowseGeography({ ...browse(), cities: [browseCity("Bad Key")] }, ORG), null);
  assert.equal(parseBrowseGeography({ ...browse(), cities: [browseCity("alpha-city", { country: "ZZ" })] }, ORG), null);
  assert.equal(parseBrowseGeography(null, ORG), null);
  assert.equal(parseBrowseGeography([], ORG), null);
});

test("название города в строке и шапке: русское из справочника по связи или по ru/en, иначе подпись карточки (25.11.2026)", () => {
  const directory = {
    cities: [{ key: "shanghai", nameRu: "Шанхай", nameEn: "Shanghai" }, { key: "guangzhou", nameRu: "Гуанчжоу", nameEn: "Guangzhou" }],
    institutions: [{ id: "linked", cityKey: "guangzhou" }],
  };
  const latin = { id: "a", content: { name: "A", city: "SHANGHAI" } };
  const russian = { id: "b", content: { name: "B", city: "Шанхай" } };
  const linked = { id: "linked", content: { name: "C", city: "Canton" } };
  const unknown = { id: "d", content: { name: "D", city: "Ningbo" } };
  assert.equal(universityCityName(latin, directory), "Шанхай", "латиница в любом регистре — русское название справочника");
  assert.equal(universityCityName(russian, directory), "Шанхай");
  assert.equal(universityCityName(linked, directory), "Гуанчжоу", "связь с городом важнее подписи карточки");
  assert.equal(universityCityName(unknown, directory), "Ningbo", "города нет в справочнике — подпись карточки как есть");
  assert.equal(universityCityName(latin, null), "SHANGHAI", "справочник не прочитался — подпись карточки");
  assert.equal(universityCityName({ id: "e", content: { name: "E", city: "  " } }, directory), null);
  // Латинская и русская подписи одного города — одна группа.
  const groups = groupCountryUniversities([latin, russian, linked], directory);
  assert.deepEqual(groups.map((group) => [group.label, group.items.length]), [["Гуанчжоу", 1], ["Шанхай", 2]]);
});

test("снимки стран в проекте: у каждого файла записаны автор, адрес и лицензия, лишних и изменённых файлов нет", () => {
  const folder = new URL("../src/content/countries/", import.meta.url);
  const { photos } = JSON.parse(readFileSync(new URL("photos.json", folder), "utf8"));
  assert.deepEqual(photos.map((photo) => photo.file.path).sort(), readdirSync(new URL("photos/", folder)).map((name) => `photos/${name}`).sort());
  for (const { country, author, authorUrl, sourceUrl, licence, licenceUrl, file } of photos) {
    const bytes = readFileSync(new URL(file.path, folder));
    assert.deepEqual([file.path, bytes.length, createHash("sha256").update(bytes).digest("hex")], [`photos/${country.toLowerCase()}.webp`, file.bytes, file.sha256], country);
    assert.ok(author && licence, country);
    for (const url of [authorUrl, sourceUrl, licenceUrl]) assert.equal(new URL(url).origin, "https://unsplash.com", country);
  }
});
