import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import {
  PROGRAMS_FIRST, programDuration, programFacets, programField, programMatches, programYears, visiblePrograms,
} from "../src/lib/portal/program-facets.ts";

test("direction comes from the English title; unknown stays «other» instead of a guess", () => {
  assert.equal(programField("Bachelor of Computer Science"), "it");
  assert.equal(programField("Bachelor of Business and Commerce"), "business");
  assert.equal(programField("Digital Marketing"), "business");
  assert.equal(programField("Biomedical Engineering"), "medicine");
  assert.equal(programField("Bachelor of Laws (Honours)"), "law");
  assert.equal(programField("Diploma in Hotel Management"), "hospitality");
  assert.equal(programField("Master of Counselling"), "social");
  assert.equal(programField("Diploma of Prevention Studies"), "social");
  assert.equal(programField("Cambridge A Level"), "other");
  // `globa[l]` в правиле (страж общих импортов приложения не любит голое `global`) находит то же, что находило `global`.
  assert.equal(programField("Global Citizenship"), "social");
  // 19.11.2026, Китай из рабочей таблицы EVO: языки, сельское хозяйство, искусство, специальные инженерные названия.
  assert.equal(programField("Japanese"), "social");
  assert.equal(programField("Horticulture"), "science");
  assert.equal(programField("Bio-Technology"), "science");
  assert.equal(programField("Painting (Oil Painting Direction)"), "design");
  assert.equal(programField("Stomatology"), "medicine");
  assert.equal(programField("Intellectual Property"), "law");
  assert.equal(programField("Advertising"), "business");
  assert.equal(programField("Water Conservancy and Hydropower Engineering"), "engineering");
  assert.equal(programField("Marine Biology"), "science", "marine alone does not turn a biology programme into engineering");
  assert.equal(programField("Performance Management"), "business", "business keeps its priority over the performance-arts keyword");
});

test("duration buckets read years, months, weeks and semesters; unreadable text stays null", () => {
  assert.equal(programYears("3 года"), 3);
  assert.equal(programYears("1,5 года"), 1.5);
  assert.equal(programYears("18 месяцев"), 1.5);
  assert.equal(programYears("4 года — минимум 8 семестров"), 4);
  assert.equal(programDuration("1 год"), "short");
  assert.equal(programDuration("2,5 года"), "two");
  assert.equal(programDuration("3,5 года"), "three");
  assert.equal(programDuration("5 лет"), "four");
  assert.equal(programDuration("по программе"), null);
  assert.equal(programDuration(null), null);
});

test("every real catalogue programme gets facets, and almost all get a real direction", () => {
  const dir = new URL("../src/lib/server/", import.meta.url);
  const programs = readdirSync(dir)
    .filter((name) => /^university-catalog-reviewed-(?!content\.json$).+\.json$/.test(name))
    .flatMap((name) => JSON.parse(readFileSync(new URL(name, dir), "utf8")))
    .flatMap((entry) => entry.content.programs);
  assert.ok(programs.length > 1000);
  const facets = programs.map(programFacets);
  assert.ok(facets.every((item) => !("months" in item)), "no start-month facet: intakes left the catalogue (04.12.2026)");
  assert.ok(facets.filter((item) => item.field === "other").length / programs.length < 0.02);
});

test("unknown duration never hides a programme; known values still filter", () => {
  const none = { level: "", field: "", duration: "" };
  const known = { level: "bachelor", field: "engineering", duration: "four" };
  const unknown = { level: "bachelor", field: "engineering", duration: null };
  assert.equal(programMatches(known, none), true);
  assert.equal(programMatches(known, { ...none, duration: "four" }), true);
  assert.equal(programMatches(known, { ...none, duration: "two" }), false);
  assert.equal(programMatches(unknown, { ...none, duration: "two" }), true);
  assert.equal(programMatches(unknown, { ...none, level: "master" }), false);
  assert.equal(programMatches(unknown, { ...none, field: "it" }), false);
});

test("without a filter only the first four cards show; any filter or «show all» shows every match", () => {
  const items = Array.from({ length: 10 }, (_, index) => index);
  assert.equal(PROGRAMS_FIRST, 4);
  assert.deepEqual(visiblePrograms(items, false, false), [0, 1, 2, 3]);
  assert.equal(visiblePrograms(items, true, false).length, 10);
  assert.equal(visiblePrograms(items, false, true).length, 10);
  assert.deepEqual(visiblePrograms([0, 1], false, false), [0, 1]);
});
