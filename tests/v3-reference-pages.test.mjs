import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { UNIVERSITY_PHOTOS } from "../src/lib/platform-university-catalog.ts";
import { isAgencyMediaLicense } from "../src/lib/university-photo-rights.ts";
import { matchesSearch, searchPrograms } from "../src/lib/portal/university-search.ts";
import { universityListItem } from "../src/lib/university-list-item.ts";
import {
  UNIVERSITY_PAGE_SIZE,
  catalogueProgramCount,
  catalogueServerPage,
  catalogueSortedPage,
  formatCatalogueDay,
  photoAuthorRu,
  photoLicenseRu,
  programsWord,
  sortCatalogueRows,
} from "../src/lib/v3/university-view.ts";

/**
 * Э6 плана редизайна (27.09.2026) — справочные и служебные страницы:
 * «Университеты» таблицей со сроками, «Настройки» с одной таблицей
 * интеграций, постоянные места в меню. Чистые правила — напрямую; страницы —
 * настоящим рендером `tests/e2e/reference-static-render.cjs --json`
 * (синтетические сотрудники и состояние сервисов, каталог — проверенные
 * шаблоны карточек репозитория), без живого backend.
 */

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
let sequence = 0;
function university(name, programs) {
  sequence += 1;
  return {
    id: `57ce9b97-43fb-4563-9c61-${String(sequence).padStart(12, "0")}`, version: 1, publishedAt: "2026-09-10T00:00:00+00:00",
    content: {
      name, country: "CN", city: null, overview: "Описание.", websiteUrl: "https://example.org", sourceUrl: "https://example.org/source",
      verifiedOn: "2026-09-10", notes: "", photoKey: null,
      programs: programs.map(([level, intakes], index) => ({
        id: `p-${index}`, title: `Программа ${index + 1}`, level, duration: null, language: null, summary: "Кратко.",
        sourceUrl: "https://example.org/program", intakes,
      })),
    },
  };
}

/* ------------------------------------------------------------ Каталог */

test("catalogue order: by name across the whole catalogue; «programs» puts the card with more programmes of the level first", () => {
  const one = university("Яблоко", [["master", []]]);
  const two = university("Альфа", [["bachelor", []], ["bachelor", []]]);
  const none = university("Аист", [["bachelor", []]]);
  // 364: the list sorts light rows (the same projection the SQL read returns).
  const items = [one, two, none].map(universityListItem);
  assert.deepEqual(sortCatalogueRows(items, "").map((row) => row.university.content.name), ["Аист", "Альфа", "Яблоко"]);
  assert.deepEqual(sortCatalogueRows(items, "", "programs").map((row) => row.university.content.name), ["Альфа", "Аист", "Яблоко"]);
  // The level filter counts the programmes of that level only.
  const byLevel = sortCatalogueRows(items, "bachelor", "programs");
  assert.deepEqual(byLevel.map((row) => [row.university.content.name, catalogueProgramCount(row.university, "bachelor")]), [["Альфа", 2], ["Аист", 1], ["Яблоко", 0]]);
  assert.equal("deadline" in sortCatalogueRows(items, "")[0], false, "the rows carry no deadline: catalogue intakes are gone");
});

test("catalogue pages: honest «N–M из K» from the complete read, none from the name-ordered server page", () => {
  const rows = Array.from({ length: 65 }, (_, index) => ({ university: universityListItem(university(`В${index}`, [["bachelor", []]])) }));
  assert.equal(UNIVERSITY_PAGE_SIZE, 30);
  assert.deepEqual({ ...catalogueSortedPage(rows, 0), rows: undefined }, { rows: undefined, total: 65, first: 1, last: 30, previousOffset: null, nextOffset: 30, order: "full" });
  assert.deepEqual({ ...catalogueSortedPage(rows, 60), rows: undefined }, { rows: undefined, total: 65, first: 61, last: 65, previousOffset: 30, nextOffset: null, order: "full" });
  // An address past the end is an empty page whose «Назад» leads to the last real page.
  const past = catalogueSortedPage(rows, 300);
  assert.equal(past.rows.length, 0);
  assert.equal(past.first, 0);
  assert.equal(past.previousOffset, 60);
  const server = catalogueServerPage(rows.slice(0, 30).map((row) => row.university), 30, 60);
  assert.equal(server.total, null, "no total without the complete read");
  assert.equal(server.order, "server");
  assert.deepEqual([server.first, server.last, server.previousOffset, server.nextOffset], [31, 60, 0, 60]);
});

test("dates and words: dense day, year only when not current, the programme count word", () => {
  assert.equal(formatCatalogueDay("2026-10-15", "2026-09-27"), "15.10");
  assert.equal(formatCatalogueDay("2027-01-15", "2026-09-27"), "15.01.27");
  assert.deepEqual([1, 2, 5, 11, 12, 21, 22, 25].map(programsWord),
    ["программа", "программы", "программ", "программ", "программ", "программа", "программы", "программ"]);
});

test("photo credit: every licence note and author note of the library reads in Russian; licence names and author names stay as in the source", () => {
  for (const [key, photo] of Object.entries(UNIVERSITY_PHOTOS)) {
    // Фото «с сайта агентства» (решение владельца 07.12.2026) подписи не имеет нигде: перевод строки лицензии не нужен.
    if (isAgencyMediaLicense(photo.license)) continue;
    const license = photoLicenseRu(photo.license);
    assert.doesNotMatch(license, /embedding|license|reserved|Public domain|Rights holder/u, `${key}: ${photo.license}`);
    // Review #1079: 21 author strings carried «(photographer not named)» or «(official website; photographer not stated)».
    const author = photoAuthorRu(photo.author);
    assert.doesNotMatch(author, /photographer|official website|not stated|not named|Photographs by|Wikipedia user|at English Wikipedia/u, `${key}: ${photo.author}`);
    const name = photo.author.replace(/\s*\([^)]*(?:photographer|official website)[^)]*\)$/u, "").replace(/^Photographs by\s+/u, "")
      .replace(/^Czech Wikipedia user\s+/u, "").replace(/\s+at English Wikipedia$/u, "");
    assert.ok(author.includes(name), `${key}: the author name stays as in the source (${name})`);
  }
  assert.equal(photoAuthorRu("China Jiliang University (photographer not named)"), "China Jiliang University — фотограф не указан");
  assert.equal(photoAuthorRu("Bilkent University (official website; photographer not stated)"), "Bilkent University — официальный сайт; фотограф не указан");
  assert.equal(photoAuthorRu("Photographs by Radosław Drożdżewski (User:Zwiadowca21)"), "Radosław Drożdżewski (User:Zwiadowca21)");
  assert.equal(photoAuthorRu("Chongkian"), "Chongkian");
  assert.equal(photoAuthorRu("Some future (note)"), "Some future (note)", "an unknown note is shown as is");
  assert.equal(photoLicenseRu("CC BY-SA 4.0"), "CC BY-SA 4.0");
  assert.equal(photoLicenseRu("Official-source embedding; no reuse license stated"), "с официального сайта, лицензия не указана");
  assert.equal(photoLicenseRu("Some future note"), "Some future note", "an unknown note is shown as is, not guessed");
});

/* ------------------------------------------------------------ Страницы */

const pages = JSON.parse(execFileSync(
  process.execPath,
  [fileURLToPath(new URL("./e2e/reference-static-render.cjs", import.meta.url)), "--json"],
  { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
));
const page = (name) => pages.find((entry) => entry.name === name)?.html ?? assert.fail(name);
const text = (html) => html.replace(/<svg[\s\S]*?<\/svg>/gu, "").replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ");

// Каталог страниц — те же проверенные шаблоны карточек, что отдаёт стенд (`reference-static-render.cjs`): число вузов считается из них.
const catalogueCards = ["china", "malaysia", "europe", "turkey", "international", "other"]
  .flatMap((name) => JSON.parse(source(`src/lib/server/university-catalog-reviewed-${name}.json`)));
// Строки таблицы «Нового вида»: `DataTable` рисует `<tr>` без своих атрибутов, имя вуза — `div[data-university-row]` в первой ячейке.
const tableRows = (html) => [...html.matchAll(/<tr[^>]*><td[^>]*><div data-university-row="[^"]+"[\s\S]*?<\/tr>/gu)].map((match) => match[0]);

test("«Университеты»: one dense table of 30 rows with the photo and an honest count", () => {
  const html = page("universities-list");
  // The count below comes from the same reviewed catalogue the harness renders; it proves «the full total, not the page
  // size» only while the catalogue is larger than one page.
  assert.ok(catalogueCards.length > 30, `the catalogue is larger than one page (${catalogueCards.length})`);
  assert.match(html, new RegExp(`<h1 class="t-page-title[^"]*">Университеты<span[^>]*>${catalogueCards.length}</span></h1>`, "u"), "count from the complete read");
  assert.match(html, /data-testid="v3-universities-next"/u);
  assert.match(html, /<div role="region" aria-label="Университеты"[^>]*><table/u);
  const rows = tableRows(html);
  assert.equal(rows.length, 30);
  // Страна и город — вторая строка ячейки имени («Китай · Шанхай»), своей колонки у страны больше нет.
  assert.deepEqual(text(html.match(/<thead[\s\S]*?<\/thead>/u)[0]).trim().split(" ").filter(Boolean),
    ["Университет", "Программы"]);
  assert.ok(rows.every((row) => /<span class="block truncate t-meta text-fg-2">[^<·]+ · [^<]+<\/span>/u.test(row)), "country · city under each name");
  // Catalogue intakes are gone: no deadline column and no deadline placeholders in the list.
  assert.doesNotMatch(html, /data-deadline=|Ближайший срок|Срок не подтверждён/u);
  const names = rows.map((row) => row.match(/data-university-row="[^"]+"[\s\S]*?<a [^>]*title="([^"]+)"/u)[1]);
  const collator = new Intl.Collator("ru", { sensitivity: "base", numeric: true });
  assert.deepEqual(names, [...names].sort((a, b) => collator.compare(a, b)), "the default order is by name");
  assert.ok(rows.every((row) => /<figure class="size-12[^"]*"><img[^>]*alt=""|<span aria-hidden="true" class="grid size-12/u.test(row)), "a 48 px photo or its neutral place in each row");
  assert.match(html, new RegExp(`<nav aria-label="Страницы каталога"[\\s\\S]*?1–30</span> из <span class="tabular-nums">${catalogueCards.length}</span>`, "u"));
  assert.match(html, /href="\/universities\?offset=30"/u);
  // «Управлять каталогом» is a quiet outline button, not the page's red action.
  const end = html.indexOf("Управлять каталогом</a>");
  assert.ok(end > 0, "manage link");
  const manage = html.slice(html.lastIndexOf("<a ", end), end);
  assert.doesNotMatch(manage, /bg-accent|btn/u);
  assert.doesNotMatch(html, /Фото: |Photo by|Сроки подачи — в карточке/u, "no credits and no placeholders in the list");
});

test("«Университеты»: search runs by itself after a pause and without scripts is a plain GET form; filters are links with removable chips", () => {
  // «Новый вид» (#1327) заменил строку из двух `select` и «Найти» (прежний `UniversityToolbar`): поиск `ListSearch` с `liveMs`, фильтры ссылками.
  const html = page("universities-list-filtered");
  // 25.11.2026: в заголовках таблицы нет стрелок сортировки (они переставляли 30 строк страницы); порядок — меню «Порядок».
  assert.doesNotMatch(html.slice(html.indexOf("<thead"), html.indexOf("</thead>")), /aria-sort=/u);
  assert.match(html, /<form role="search" aria-label="Поиск университетов"[^>]*action="\/universities" method="get">/u, "works without scripts: a GET form");
  assert.match(html, /<input type="hidden" name="country" value="MY"\/><input type="hidden" name="level" value="bachelor"\/>/u, "the chosen filters ride along with a search");
  assert.match(html, /data-testid="list-filters"/u);
  // Each chosen filter is a chip whose link removes only that filter; none on the unfiltered list.
  const chip = (label) => html.match(new RegExp(`<a [^>]*aria-label="Убрать фильтр: ${label}"[^>]*>`, "u"))?.[0] ?? assert.fail(label);
  assert.match(chip("Страна: Малайзия"), /data-testid="list-filter-applied"[^>]*href="\/universities\?level=bachelor"/u);
  assert.match(chip("Уровень: Бакалавриат"), /data-testid="list-filter-applied"[^>]*href="\/universities\?country=MY"/u);
  assert.doesNotMatch(page("universities-list"), /data-testid="list-filter-applied"/u);
  const list = source("src/components/staff/universities-next/UniversitiesListNext.tsx");
  assert.match(list, /<ListSearch action="\/universities" value=\{query\} placeholder="Найти университет" label="Поиск университетов" hidden=\{searchHidden\} liveMs=\{400\} \/>/u, "search runs by itself after a pause");
  assert.match(list, /<LinkFilters bar=\{filters\} \/>/u);
  const search = source("src/components/staff/list-next/ListSearch.tsx");
  assert.match(search, /timer\.current = setTimeout\(\(\) => go\(event\.target\.value, true\), liveMs\)/u);
  assert.match(search, /router\.replace\(href, \{ scroll: false \}\)/u, "the pause search does not stack history entries");
  // The Malaysian bachelor filters reached the read: as many rows as cards that match, no pagination.
  const expected = catalogueCards.filter((card) => card.content.country === "MY" && card.content.programs.some((program) => program.level === "bachelor")).length;
  assert.ok(expected > 0);
  assert.match(html, new RegExp(`<h1 class="t-page-title[^"]*">Университеты<span[^>]*>${expected}</span></h1>`, "u"));
  assert.equal(tableRows(html).length, expected);
  assert.doesNotMatch(html, /aria-label="Страницы каталога"/u);
});

test("catalogue read (364): one light read per page, no paging of full cards, the old pages by name only past the limit", () => {
  const offsets = (name) => pages.find((entry) => entry.name === name).catalogueOffsets;
  assert.deepEqual(offsets("universities-list"), ["rows"], "the whole catalogue in one light call");
  assert.deepEqual(offsets("universities-list-filtered"), ["rows"], "a filtered list: one call too");
  // Past the limit the light read answers complete = false and the page reads the old server page by name, offset 0.
  assert.deepEqual(offsets("universities-list-over-limit"), ["rows", 0], "past the limit: the old page by name");
  assert.doesNotMatch(page("universities-list-over-limit"), /Не удалось загрузить каталог/u);
  const reader = source("src/lib/v3/university-source.ts");
  assert.match(reader, /rpc\("staff_university_catalog_rows_v1"/u);
  assert.match(reader, /if \(read\.complete\) return \{ kind: "complete", items: read\.items \};\s*const page = await readStaffUniversities\(actor, filters\);/u,
    "past the limit: the old server page by name");
  assert.doesNotMatch(reader, /CATALOGUE_SORT_PAGES|CatalogueChangedError|readWholeCatalogue/u, "no batched reading of full cards");
});

const LEVEL_ORDER = ["language", "foundation", "diploma", "bachelor", "master", "doctorate"];

test("university page: the overview with the photo first, then programmes without intakes; the photo smaller at the side with one Russian credit line", () => {
  const html = page("universities-detail");
  const utmCount = catalogueCards.find((card) => card.key === "utm").content.programs.length;
  // 25.11.2026: «Об университете» с фото сбоку — сверху (у вуза с 53 программами оно уходило в самый низ), затем программы.
  const programs = html.indexOf('<section id="program-');
  const about = html.indexOf('id="university-about"');
  const photo = html.indexOf('aria-label="Фото кампуса"');
  assert.ok(about > 0 && photo > 0 && programs > Math.max(about, photo), "overview card with the photo → programmes");
  // Длинный список (9+ программ) — поиск по названию и свёрнутые группы по уровню со счётчиком, в порядке уровней каталога.
  const levels = [...html.matchAll(/<details[^>]*data-program-level="([a-z]+)"/gu)].map((match) => match[1]);
  if (utmCount >= 9) {
    assert.match(html, /<h2 id="university-programs"[^>]*>Программы<\/h2>/u);
    assert.match(html, /<label for="university-program-search" class="sr-only">Поиск по названию и описанию программы<\/label>/u);
    assert.deepEqual(levels, [...new Set(catalogueCards.find((card) => card.key === "utm").content.programs.map((program) => program.level))].sort((a, b) => LEVEL_ORDER.indexOf(a) - LEVEL_ORDER.indexOf(b)));
    assert.doesNotMatch(html, /<details[^>]*data-program-level="[a-z]+"[^>]* open/u, "несколько уровней — все свёрнуты");
  } else assert.equal(levels.length, 0);
  // Name and place read as one unit: the place is the line under the h1, the Admin links come after it.
  const utm = utmCount;
  const h1 = html.indexOf("<h1");
  const place = html.indexOf(`<p class="t-meta basis-full text-fg-3">Малайзия · Johor Bahru · ${utm} программ</p>`);
  assert.ok(h1 > 0 && place > h1 && html.indexOf('data-testid="university-manage-menu"') > place && programs > place, "h1 → place → Admin menu «⋯» → programmes");
  assert.equal([...html.matchAll(/Малайзия · Johor Bahru/gu)].length, 1, "the place once");
  assert.match(html, /<a class="inline-flex min-h-11[^"]*" href="\/universities">(?:<svg[\s\S]*?<\/svg>)?Все университеты<\/a>/u);
  assert.match(html, /data-photo-credit="">Фото: <a[^>]*>[^<]+<span class="sr-only"> \(в новой вкладке\)<\/span><\/a> · <a[^>]*>CC BY-SA 4\.0<span/u);
  assert.match(html, /<aside aria-label="Фото кампуса" class="hidden min-w-0 has-\[\.v3-uni-photo\]:block">/u, "the photo is the cover of the overview card, gone when there is no photo");
  assert.match(html, /aspect-\[16\/9\][^"]*@3xl:aspect-\[5\/2\]/u, "the photo is the full-width cover of the overview card");
  assert.doesNotMatch(html, /Срок подачи|data-cell="deadline"|Приём закрыт по данным источника|Наборы: /u, "no intake table on the card");
  const [year, month, day] = catalogueCards.find((card) => card.key === "utm").content.verifiedOn.split("-");
  assert.match(html, new RegExp(`>Данные проверены <time dateTime="${year}-${month}-${day}"[^>]*>${day}\\.${month}</time>`, "u"), "the card's own verification day");
  // 25.11.2026: «Бланки университета» и «Предложить обновление» — пункты меню «⋯» рядом с названием (в разметке меню закрыто).
  assert.match(html, /<button[^>]*aria-label="Действия с карточкой университета"[^>]*data-testid="university-manage-menu"/u);
  assert.doesNotMatch(html.slice(html.indexOf("<main"), html.indexOf("</main>")), /(?<![:\w-])bg-accent(?![\w-])/u, "no solid red on the reference page");
});

test("university page: the programme search reads the Russian description as well as the English title", () => {
  // utm — карточка с длинным списком, поле поиска есть. Названия программ английские, описания русские.
  const programs = catalogueCards.find((card) => card.key === "utm").content.programs;
  for (const query of ["компьютер", "магистратура"]) {
    assert.equal(programs.filter((program) => matchesSearch(program.title, query)).length, 0, `${query}: no title has the word, the title alone finds nothing`);
    const found = searchPrograms(programs, query);
    assert.ok(found.length > 0, `${query}: found through the description`);
    assert.deepEqual(found, programs.filter((program) => matchesSearch(program.summary, query)), `${query}: exactly the programmes whose description has it, in the card's order`);
  }
  assert.ok(searchPrograms(programs, programs[0].title).includes(programs[0]), "a programme is still found by its own title");
  assert.deepEqual(searchPrograms(programs, "компьютер zzzz"), [], "every word of the query has to be there");
  assert.match(source("src/components/staff/universities-next/UniversityProgramGroups.tsx"), /deferred \? searchPrograms\(programs, deferred\) : programs/u, "the search box runs this search");
});

test("university page: the credit line is Russian (review #1079) and no intake state is drawn", () => {
  // apu: reviewed card whose photo author carries an English note.
  const html = page("universities-detail-unconfirmed");
  assert.doesNotMatch(html, /Срок приёма нужно уточнить|Приём открыт|Набор объявлен/u, "catalogue intakes are not shown");
  assert.match(html, /data-photo-credit="">Фото: <a[^>]*>Asia Pacific University of Technology &amp; Innovation — официальный сайт; фотограф не указан<span class="sr-only"> \(в новой вкладке\)<\/span><\/a> · <a[^>]*>с официального сайта, лицензия не указана<span class="sr-only"> \(в новой вкладке\)<\/span><\/a> · кадрировано<\/figcaption>/u);
  assert.doesNotMatch(html.match(/data-photo-credit=""[\s\S]*?<\/figcaption>/u)[0], /photographer|official website|embedding|license/u);
});
