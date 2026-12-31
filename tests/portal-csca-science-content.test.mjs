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
import { buildRows } from "../scripts/portal/generate-csca-content-seed.mjs";
import { CSCA_TEXTBOOKS } from "../src/lib/portal/csca-credits.ts";
import { parseCscaExplain, parseCscaLessonView, splitMathText } from "../src/lib/portal/csca.ts";

const SUBJECTS = [["physics", 26], ["chemistry", 23]];

test("the licences screen credits exactly the textbooks named in the content sources", () => {
  for (const [subject] of SUBJECTS) {
    const { sources } = JSON.parse(readFileSync(new URL(`../docs/design/portal/content/csca/${subject}/sources.json`, import.meta.url), "utf8"));
    // Экран называет один учебник на предмет: второй источник нужно сначала добавить туда.
    assert.equal(sources.length, 1);
    const [book] = sources;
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

  test(`${subject}: the migration is the generated one`, () => {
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

// Та же проекция, что у базы (learning_item_public, learning_item_explain и learning_lesson_v2 в миграции 285).
const publicItem = (row) => ({
  itemKey: row.item_key, topicKey: row.topic_key, syllabusPoint: row.syllabus_point, difficulty: row.difficulty,
  estSeconds: row.body.est_seconds, figureKey: row.body.figure_key, stemEn: row.body.stem_en,
  options: row.body.options.map(({ id, label }) => ({ id, label })),
});
const explanation = ({ body }) => ({
  correctOptionId: body.options[body.answer_index].id,
  options: body.options.map((option) => ({ id: option.id, explainRu: option.explain_ru, explainKy: option.explain_ky })),
  solutionRu: body.solution_ru, solutionKy: body.solution_ky, terms: body.terms,
});

test("every lesson, question and explanation passes the decoders of the site and the app", () => {
  for (const [subject] of SUBJECTS) {
    const { moduleRow, topicRows, figureRows, itemRows, lessonRows, exerciseRows } = buildRows(loadScienceContent(subject));
    const items = new Map(itemRows.map((row) => [row.item_key, row]));
    const figures = new Map(figureRows.map((row) => [row.figure_key, {
      svg: row.svg, viewBox: row.view_box, altRu: row.alt_ru, altKy: row.alt_ky, altEn: row.alt_en,
    }]));
    const topic = topicRows[0];
    const view = (lesson, keys) => parseCscaLessonView({
      module: { moduleId: moduleRow.id, moduleKey: moduleRow.module_key, version: moduleRow.version,
        track: moduleRow.track, metadata: moduleRow.metadata },
      topic: { topicKey: topic.topic_key, orderIndex: topic.order_index, metadata: topic.metadata },
      lesson: { lessonId: lesson.id, lessonKey: lesson.lesson_key, orderIndex: lesson.order_index,
        metadata: lesson.metadata, theory: lesson.theory,
        exercises: keys.map((key, index) => ({ ...publicItem(items.get(key)), type: "item", exerciseId: lesson.id, orderIndex: index + 1 })) },
      figures: Object.fromEntries([...lesson.theory.map((block) => block.figure_key), ...keys.map((key) => items.get(key).body.figure_key)]
        .filter(Boolean).map((key) => [key, figures.get(key)])),
      draft: null,
      latestCompleted: null,
    });
    for (const lesson of lessonRows) {
      const keys = exerciseRows.filter((row) => row.lesson_id === lesson.id).map((row) => row.body.item_key);
      const decoded = view(lesson, keys);
      assert.equal(decoded.lesson.theory.length, lesson.theory.length, `${lesson.lesson_key}: a theory block was dropped`);
    }
    // Диагностика и пробные не лежат в уроках: тот же разбор заданий, пачками по 20.
    const keys = [...items.keys()];
    for (let i = 0; i < keys.length; i += 20) view(lessonRows[0], keys.slice(i, i + 20));
    for (const row of itemRows) parseCscaExplain(explanation(row));
  }
});

test("chemical equations: balance and charge are checked, bonds are not read as gaps", () => {
  assert.deepEqual(unbalancedEquations("CH₂=CH₂ + Br₂ → CH₂BrCH₂Br"), []);
  assert.deepEqual(unbalancedEquations("C₂H₅OH + CH₃COOH ⇌ CH₃COOC₂H₅ + H₂O"), []);
  assert.deepEqual(unbalancedEquations("Fe³⁺ + e⁻ → Fe²⁺"), []);
  assert.deepEqual(unbalancedEquations("2H₂(г) + O₂(г) = 2H₂O(ж), а по уравнению n(H₂O) = n(H₂) = 2.0 моль"), []);
  assert.deepEqual(unbalancedEquations("H₂ + ½O₂ → H₂O; CaCO₃ →t° CaO + CO₂↑"), []);
  assert.equal(unbalancedEquations("H₂ + O₂ → H₂O").length, 1);
  assert.equal(unbalancedEquations("2H₂ + O₂ = H₂O").length, 1);
  assert.equal(unbalancedEquations("NH₃ + H₂O ⇌ NH₃·H₂O ⇌ NH₄⁺ + O²⁻").length, 1);
  assert.equal(unbalancedEquations("Fe³⁺ + 2e⁻ → Fe²⁺").length, 1);
});
