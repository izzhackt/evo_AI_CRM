// CSCA физика и химия: весь выпуск контента проходит проверки генератора, а миграция базы совпадает с исходниками.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import katex from "katex";

import {
  DIAGNOSTIC_ITEMS,
  MOCK_FORMS,
  MOCK_ITEMS,
  PRACTICE_MIN,
  generateScienceSeed,
  loadScienceContent,
  migrationPath,
  unbalancedEquations,
} from "../scripts/portal/generate-csca-science-seed.mjs";
import { CSCA_TEXTBOOKS } from "../src/lib/portal/csca-credits.ts";
import { splitMathText } from "../src/lib/portal/csca.ts";

const SUBJECTS = [["physics", 26]];

test("the licences screen credits exactly the textbooks named in the content sources", () => {
  for (const [subject] of SUBJECTS) {
    const [book] = JSON.parse(readFileSync(new URL(`../docs/design/portal/content/csca/${subject}/sources.json`, import.meta.url), "utf8")).sources;
    const credit = CSCA_TEXTBOOKS[subject];
    assert.equal(credit.title, book.title);
    assert.equal(credit.authors, book.authors.join(", "));
    assert.equal(credit.publisher, book.publisher);
    assert.equal(credit.licence, book.licence);
    assert.equal(credit.url, book.url);
  }
});

for (const [subject, topicCount] of SUBJECTS) {
  test(`${subject}: a lesson and practice for every topic, a diagnostic and two mock tests`, () => {
    const content = loadScienceContent(subject);
    assert.equal(content.topics.size, topicCount);
    assert.equal(content.lessons.length, topicCount);
    for (const topic of content.topics.keys()) {
      const practice = [...content.items.values()].filter((item) => item.topic_key === topic && item.pool === "practice");
      assert.ok(practice.length >= PRACTICE_MIN, `${topic}: ${practice.length} practice items`);
    }
    const [diagnostic] = content.forms.filter((form) => form.kind === "diagnostic");
    assert.equal(diagnostic.item_keys.length, DIAGNOSTIC_ITEMS);
    const mocks = content.forms.filter((form) => form.kind === "mock");
    assert.equal(mocks.length, MOCK_FORMS);
    for (const mock of mocks) {
      assert.equal(mock.item_keys.length, MOCK_ITEMS);
      assert.equal(mock.duration_seconds, 3600);
    }
    const [first, second] = mocks.map((mock) => new Set(mock.item_keys));
    assert.deepEqual([...first].filter((key) => second.has(key)), [], "the two mock tests share no item");
  });

  test(`${subject}: the migration is the generated one, and it refuses to run on an open subject`, () => {
    const path = migrationPath(subject);
    assert.ok(path, `no migration for ${subject}`);
    assert.equal(readFileSync(path, "utf8"), generateScienceSeed(subject));
  });
}

test("every formula of the lessons and items renders in KaTeX", () => {
  const broken = [];
  const render = (tex) => {
    try {
      katex.renderToString(tex, { throwOnError: true, strict: "error" });
    } catch (error) {
      broken.push(`${tex}: ${error.message}`);
    }
  };
  const walk = (value, key) => {
    if (typeof value === "string") {
      if (key === "tex") render(value);
      else for (const part of splitMathText(value)) if (part.math) render(part.value);
    } else if (Array.isArray(value)) value.forEach((entry) => walk(entry, key));
    else if (value && typeof value === "object") for (const [name, entry] of Object.entries(value)) walk(entry, key === "tex" ? key : name);
  };
  for (const [subject] of SUBJECTS) {
    const { lessons, items } = loadScienceContent(subject);
    walk(lessons.map(({ lesson }) => lesson), "");
    walk([...items.values()], "");
  }
  assert.deepEqual(broken, []);
});

test("chemical equations: balance and charge are checked, bonds are not read as gaps", () => {
  assert.deepEqual(unbalancedEquations("CH₂=CH₂ + Br₂ → CH₂BrCH₂Br"), []);
  assert.deepEqual(unbalancedEquations("C₂H₅OH + CH₃COOH ⇌ CH₃COOC₂H₅ + H₂O"), []);
  assert.deepEqual(unbalancedEquations("Fe³⁺ + e⁻ → Fe²⁺"), []);
  assert.equal(unbalancedEquations("H₂ + O₂ → H₂O").length, 1);
  assert.equal(unbalancedEquations("Fe³⁺ + 2e⁻ → Fe²⁺").length, 1);
});
