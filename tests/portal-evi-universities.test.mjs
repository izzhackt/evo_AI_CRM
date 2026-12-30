import assert from "node:assert/strict";
import test from "node:test";

import { resolveEviLinks } from "../src/lib/server/evi/links.ts";
import { EVI_TOOLS, readEviUniversityCatalog, resetEviUniversityCatalog, runEviTool, searchEviUniversities } from "../src/lib/server/evi/universities.ts";
import { CN_ID, MY_ARTS_ID, MY_ID, fakeCatalogClient } from "./fixtures/evi-catalog.mjs";

// Поиск Эви по каталогу вузов (31.12.2026): те же опубликованные данные, что видит ученик, правами его сессии. Всё выдумано.
const ORG = "99999999-9999-4999-8999-999999999999";
const run = (client, name, input, extra = {}) => runEviTool(name, input, { client, organizationId: ORG, ...extra });
const parsed = (result) => {
  assert.equal(result.isError, undefined, result.content);
  return JSON.parse(result.content);
};

test.beforeEach(() => resetEviUniversityCatalog());

test("search filters by country, city in any language, field, level and teaching language", async () => {
  const client = fakeCatalogClient();
  const found = async (input) => parsed(await run(client, "search_universities", input)).universities.map((item) => item.id).sort();
  assert.deepEqual(await found({}), [CN_ID, MY_ID, MY_ARTS_ID].sort());
  assert.deepEqual(await found({ country: "MY" }), [MY_ARTS_ID, MY_ID].sort());
  assert.deepEqual(await found({ city: "shanghai" }), [CN_ID]);
  assert.deepEqual(await found({ city: "Куала-Лумпур", field: "design" }), [MY_ARTS_ID]);
  assert.deepEqual(await found({ field: "it", level: "bachelor" }), [CN_ID, MY_ID].sort());
  // Язык не указан в карточке — не «нет», а «неизвестно»; с указанным английским такой вуз идёт после.
  const english = parsed(await run(client, "search_universities", { field: "it", language: "english", level: "bachelor" }));
  assert.deepEqual(english.universities.map((item) => item.id), [CN_ID, MY_ID]);
  assert.match(english.universities[1].examples[0], /язык не указан/u);
  // Китайский только там, где он назван.
  assert.deepEqual(await found({ language: "chinese", field: "it" }), [CN_ID, MY_ID].sort());
  assert.deepEqual(await found({ text: "graphic" }), [MY_ARTS_ID]);
  assert.deepEqual(await found({ text: "Demo Shanghai" }), [CN_ID]);
  assert.deepEqual(await found({ country: "TR" }), []);
});

test("a programme that names two fields is found under both, the main one first", () => {
  const program = (id, title) => ({ id, title, level: "bachelor", duration: "3 года", language: "английский", summary: "Коротко.", sourceUrl: "https://example.org/program", intakes: [] });
  const catalog = { universities: [{ id: MY_ID, name: "Demo Media Institute", country: "MY", city: "Куала-Лумпур", cityAliases: [],
    programs: [program("p1", "Multimedia Design"), program("p2", "Graphic Design")] }] };
  const engineering = { universities: [{ ...catalog.universities[0], programs: [program("p3", "Computer Engineering (English)")] }] };
  assert.equal(searchEviUniversities(engineering, { field: "social" }).found, 0);
  assert.equal(searchEviUniversities(engineering, { field: "engineering" }).found, 1);
  const design = searchEviUniversities(catalog, { field: "design" }).universities[0];
  assert.equal(design.matchingPrograms, 2);
  assert.match(design.examples[0], /^Graphic Design/u);
  assert.equal(searchEviUniversities(catalog, { field: "it" }).universities[0].matchingPrograms, 1);
});

test("an empty field search tells the model to look by the programme name, other empty searches do not", async () => {
  const client = fakeCatalogClient();
  const search = async (input) => parsed(await run(client, "search_universities", input));
  assert.match((await search({ country: "MY", field: "medicine" })).hint, /text/u);
  assert.equal((await search({ country: "MY", field: "it" })).hint, undefined, "found something — no hint");
  assert.equal((await search({ country: "TR" })).hint, undefined, "no field asked — nothing to widen");
});

test("search results carry the id, the Russian country and city, a count by country and short program examples", async () => {
  const result = parsed(await run(fakeCatalogClient(), "search_universities", { field: "it" }));
  assert.equal(result.found, 2);
  assert.deepEqual(result.byCountry, { "Китай": 1, "Малайзия": 1 });
  const shanghai = result.universities.find((item) => item.id === CN_ID);
  assert.deepEqual([shanghai.name, shanghai.country, shanghai.city, shanghai.matchingPrograms], ["Demo Shanghai University", "Китай", "Шанхай", 2]);
  assert.ok(shanghai.examples.every((line) => line.includes("Бакалавриат")));
  assert.doesNotMatch(JSON.stringify(result), /рабочей таблицы|overview|websiteUrl/u, "internal notes and links stay out");
});

test("details give programs and published prices, never the student's own fields", async () => {
  const client = fakeCatalogClient();
  const detail = parsed(await run(client, "university_details", { universityId: MY_ID.toUpperCase() }));
  assert.equal(detail.name, "Demo Kuala Lumpur University");
  assert.equal(detail.programsTotal, 2);
  assert.equal(detail.costs.tuition.length, 1);
  // Разряды чисел разделены неразрывными пробелами: сравниваем с любыми пробелами.
  const spaced = (line) => line.replace(/\s/gu, " ");
  assert.match(spaced(detail.costs.tuition[0]), /^обучение · Бакалавриат · на английском · 25 000–30 000 MYR в год · ≈ \$6 100–7 300 · 2026 · Без налога\.$/u);
  assert.match(spaced(detail.costs.other[0]), /^жильё · 600 MYR в месяц · ≈ \$146 · 2026$/u);
  assert.doesNotMatch(JSON.stringify(detail), /личное|favored|openConsultation|preparations|studentCaseId|77777777|рабочей таблицы/iu);
  const none = parsed(await run(client, "university_details", { universityId: CN_ID, level: "master" }));
  assert.equal(none.programsTotal, 1);
  assert.equal(none.costs, null, "no published prices — no numbers to quote");
});

test("a bad tool call or an unreadable catalogue answers with an error the model can act on, not a guess", async () => {
  const client = fakeCatalogClient();
  for (const [name, input] of [
    ["delete_universities", {}],
    ["search_universities", { sql: "drop" }],
    ["search_universities", { country: "FR" }],
    ["search_universities", { field: 7 }],
    ["university_details", {}],
    ["university_details", { universityId: "1; select" }],
    ["search_universities", "MY"],
  ]) {
    const result = await run(client, name, input);
    assert.equal(result.isError, true, `${name} ${JSON.stringify(input)}`);
  }
  assert.deepEqual(client.calls, [], "nothing is read for a bad call");
  const broken = fakeCatalogClient({ student_university_index_v1: () => ({ broken: true }) });
  assert.equal((await run(broken, "search_universities", {})).isError, true);
});

test("the catalogue is read once per organisation for ten minutes; a failed read is not kept", async () => {
  const client = fakeCatalogClient();
  const t = 1_000_000;
  await readEviUniversityCatalog(client, ORG, t);
  await readEviUniversityCatalog(client, ORG, t + 9 * 60_000);
  assert.equal(client.calls.filter((call) => call === "platform.student_university_index_v1").length, 1);
  await readEviUniversityCatalog(client, ORG, t + 11 * 60_000);
  assert.equal(client.calls.filter((call) => call === "platform.student_university_index_v1").length, 2);

  resetEviUniversityCatalog();
  let fail = true;
  const flaky = fakeCatalogClient({ student_university_index_v1: () => (fail ? { broken: true } : undefined) });
  await assert.rejects(readEviUniversityCatalog(flaky, ORG, t));
  fail = false;
  await assert.rejects(readEviUniversityCatalog(flaky, ORG, t + 1), "the retry reads again");
  assert.equal(flaky.calls.filter((call) => call === "platform.student_university_index_v1").length, 2);
});

test("an empty search of a catalogue says so; the tool list is fixed and closed", () => {
  assert.deepEqual(searchEviUniversities({ universities: [] }, {}), { found: 0, byCountry: {}, universities: [] });
  assert.deepEqual(EVI_TOOLS.map((tool) => tool.name), ["search_universities", "university_details"]);
  for (const tool of EVI_TOOLS) assert.equal(tool.input_schema.additionalProperties, false, tool.name);
});

test("links under a reply keep only what exists for this student", async () => {
  const context = { client: fakeCatalogClient(), organizationId: ORG, locale: "ky" };
  const requests = [{ kind: "university", ref: MY_ID }, { kind: "university", ref: "55555555-5555-4555-8555-555555555555" }];
  assert.deepEqual(await resolveEviLinks(requests, { ...context, accessTier: "assisted" }), [{ kind: "university", id: MY_ID, label: "Demo Kuala Lumpur University" }]);
  assert.deepEqual(await resolveEviLinks([{ kind: "country", ref: "cn" }, { kind: "country", ref: "TR" }], { ...context, accessTier: "assisted" }),
    [{ kind: "country", code: "CN", label: "Кытай" }]);
  assert.deepEqual(await resolveEviLinks([{ kind: "curator", ref: "" }], { ...context, accessTier: "assisted" }), [{ kind: "curator" }]);
  assert.deepEqual(await resolveEviLinks([{ kind: "curator", ref: "" }], { ...context, accessTier: "approved" }), [{ kind: "consultation" }]);
  resetEviUniversityCatalog();
  const offline = { ...context, client: fakeCatalogClient({ student_university_index_v1: () => ({ broken: true }) }), accessTier: "approved" };
  assert.deepEqual(await resolveEviLinks([{ kind: "university", ref: MY_ID }, { kind: "curator", ref: "" }], offline), [{ kind: "consultation" }]);
});
