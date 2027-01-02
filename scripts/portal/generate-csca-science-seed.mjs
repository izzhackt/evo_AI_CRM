// CSCA physics and chemistry (31.12.2026, the owner: «курс CSCA должен быть полным и complete»):
// versioned content -> one immutable content migration per subject. Same engine, tables and checks
// as mathematics (scripts/portal/generate-csca-content-seed.mjs), plus what the science subjects need:
// a source record for every lesson and item (adapted from an open textbook or written by EVO),
// chemical equations that balance, and one file per writer's batch instead of one items file.
//
//   node scripts/portal/generate-csca-science-seed.mjs physics              print the SQL
//   node scripts/portal/generate-csca-science-seed.mjs physics --check      the migration matches the sources
//   node scripts/portal/generate-csca-science-seed.mjs physics --write      (re)write the unapplied migration
//   node scripts/portal/generate-csca-science-seed.mjs physics --lint FILE… check some content files only
//   node scripts/portal/generate-csca-science-seed.mjs physics --stats      counts
//
// Content is published closed: the track opens only with a row in platform_private.learning_track_releases.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  CONTENT_DIR, EXAM_SECONDS_PER_ITEM, MIGRATIONS_DIR, PALETTE_DARK, PALETTE_LIGHT, buildRows, checkNoCalculator,
  checkPlain, checkSvg, checkText, insert, jsonbLiteral, migrationFiles, sqlString, validateBlock, validateFigures,
} from "./generate-csca-content-seed.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export const SCIENCE_SUBJECTS = {
  physics: { modules: 5, title: "physics" },
  chemistry: { modules: 4, title: "chemistry" },
};
export const RELEASE_VERSION = "1.0.0";
export const PRACTICE_MIN = 6;
export const DIAGNOSTIC_ITEMS = 24;
export const MOCK_ITEMS = 48;
export const MOCK_FORMS = 2;

export const subjectDir = (subject) => `${CONTENT_DIR}/${subject}`;
export const migrationSuffix = (subject) => `_platform_csca_${subject}.sql`;

// ---------------------------------------------------------------------------
// Chemical equations: the atoms and the charge agree on every step of a chain joined by →, ⇌ or a spaced «=».
// ---------------------------------------------------------------------------
const ELEMENTS = new Set(("H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As "
  + "Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb "
  + "Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr").split(" "));
const SUB = "₀₁₂₃₄₅₆₇₈₉";
const SUP = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const digitsOf = (text, alphabet) => Number([...text].map((ch) => alphabet.indexOf(ch)).join(""));

const GROUP = String.raw`(?:[A-Z][a-z]?[₀-₉]*|\((?:[A-Z][a-z]?[₀-₉]*)+\)[₀-₉]*|\[(?:[A-Z][a-z]?[₀-₉]*|\((?:[A-Z][a-z]?[₀-₉]*)+\)[₀-₉]*)+\][₀-₉]*)`;
// Organic condensed formulas keep their bonds inside one term: CH₂=CH₂, CH≡CH, CH₃−COOH.
const BOND = "=≡−–-";
const FORMULA = String.raw`(?:e⁻|${GROUP}+(?:[${BOND}]${GROUP}+)*(?:·[0-9]*H₂O)?(?:[⁰¹²³⁴⁵⁶⁷⁸⁹]*[⁺⁻])?)`;
const STATE = String.raw`\((?:s|l|g|aq|г|ж|тв|р-р|разб\.|конц\.)\)`;
const TERM = String.raw`(?:(?<![A-Za-z0-9₀-₉.=≡])(?:(?:[0-9]+|½)\s?)?${FORMULA}(?![A-Za-z])(?:\s?${STATE})?(?:\s?[↑↓])?)`;
const SIDE = String.raw`${TERM}(?:\s\+\s${TERM})*`;
const ARROW = String.raw`(?:\s*(?:→|⇌)(?:\s?t°)?\s*|\s=\s)`;
const CHAIN = new RegExp(String.raw`${SIDE}(?:${ARROW}${SIDE})+`, "gu");

function parseFormula(formula) {
  if (formula === "e⁻") return { atoms: new Map(), charge: -1 };
  const atoms = new Map();
  let charge = 0;
  let body = formula;
  const sign = new RegExp(`([${SUP}]*)([⁺⁻])$`, "u").exec(body);
  if (sign) {
    charge = (sign[1] ? digitsOf(sign[1], SUP) : 1) * (sign[2] === "⁺" ? 1 : -1);
    body = body.slice(0, -sign[0].length);
  }
  body = body.replace(new RegExp(`[${BOND}]`, "gu"), "");
  const add = (element, count) => atoms.set(element, (atoms.get(element) ?? 0) + count);
  const hydrate = /·([0-9]*)H₂O$/u.exec(body);
  if (hydrate) {
    const n = hydrate[1] ? Number(hydrate[1]) : 1;
    add("H", 2 * n);
    add("O", n);
    body = body.slice(0, -hydrate[0].length);
  }
  let index = 0;
  const count = () => {
    const match = new RegExp(`^[${SUB}]+`, "u").exec(body.slice(index));
    if (!match) return 1;
    index += match[0].length;
    return digitsOf(match[0], SUB);
  };
  const group = (close) => {
    const inner = new Map();
    while (index < body.length && body[index] !== close) {
      if (body[index] === "(" || body[index] === "[") {
        const end = body[index] === "(" ? ")" : "]";
        index += 1;
        const nested = group(end);
        if (!nested) return null;
        index += 1;
        const times = count();
        for (const [element, n] of nested) inner.set(element, (inner.get(element) ?? 0) + n * times);
        continue;
      }
      const match = /^[A-Z][a-z]?/u.exec(body.slice(index));
      if (!match || !ELEMENTS.has(match[0])) return null;
      index += match[0].length;
      inner.set(match[0], (inner.get(match[0]) ?? 0) + count());
    }
    return close !== undefined && body[index] !== close ? null : inner;
  };
  const parsed = group(undefined);
  if (!parsed) return null;
  for (const [element, n] of parsed) add(element, n);
  return { atoms, charge };
}

function parseSide(side) {
  const atoms = new Map();
  let charge = 0;
  for (const raw of side.split(/\s\+\s/u)) {
    const term = raw.replace(new RegExp(STATE, "u"), "").replace(/\s?[↑↓]$/u, "").trim();
    const match = /^([0-9]+|½)?\s?(.+)$/u.exec(term);
    const coefficient = match[1] === "½" ? 0.5 : Number(match[1] ?? 1);
    const parsed = parseFormula(match[2]);
    if (!parsed) return null;
    for (const [element, n] of parsed.atoms) atoms.set(element, (atoms.get(element) ?? 0) + n * coefficient);
    charge += parsed.charge * coefficient;
  }
  return { atoms, charge };
}

const describe = (side) => [...side.atoms].sort(([a], [b]) => a.localeCompare(b)).map(([e, n]) => `${e}${n}`).join(" ")
  + (side.charge ? ` charge ${side.charge > 0 ? "+" : ""}${side.charge}` : "");

/** Unbalanced equations in a piece of text (words that are not formulas are skipped). */
export function unbalancedEquations(text) {
  const found = [];
  for (const [chain] of text.matchAll(CHAIN)) {
    // The capture keeps the arrows: sides are at even places, the arrow between two of them at odd places.
    const parts = chain.split(new RegExp(`(${ARROW})`, "u"));
    for (let i = 2; i < parts.length; i += 2) {
      // «=» is a reaction only when a side has a «+»; otherwise it is an ordinary equals sign.
      if (parts[i - 1].includes("=") && !`${parts[i - 2]}${parts[i]}`.includes(" + ")) continue;
      const left = parseSide(parts[i - 2]);
      const right = parseSide(parts[i]);
      if (!left || !right) continue;
      const elements = new Set([...left.atoms.keys(), ...right.atoms.keys()]);
      if (left.charge !== right.charge || [...elements].some((e) => left.atoms.get(e) !== right.atoms.get(e))) {
        found.push({ equation: `${parts[i - 2]} → ${parts[i]}`, left: describe(left), right: describe(right) });
      }
    }
  }
  return found;
}

// ---------------------------------------------------------------------------
// Validators.
// ---------------------------------------------------------------------------
function assertExactKeys(value, keys, path, optional = []) {
  assert.ok(value && typeof value === "object" && !Array.isArray(value), `${path} must be an object`);
  const present = Object.keys(value).filter((key) => !optional.includes(key)).sort();
  assert.deepEqual(present, [...keys].sort(), `${path} keys`);
}
const nonEmpty = (value, path) => {
  assert.equal(typeof value, "string", `${path} must be a string`);
  assert.ok(value.trim(), `${path} must not be blank`);
};
const intBetween = (value, min, max, path) =>
  assert.ok(Number.isInteger(value) && value >= min && value <= max, `${path} must be an integer ${min}..${max}`);
const pair = (value, prefix, path) => {
  nonEmpty(value[`${prefix}_ru`], `${path}.${prefix}_ru`);
  nonEmpty(value[`${prefix}_ky`], `${path}.${prefix}_ky`);
};

export function validateSources(doc) {
  assert.equal(doc.schema, "evo.csca.sources/0.1");
  const sources = new Map();
  for (const source of doc.sources) {
    assertExactKeys(source, ["id", "title", "authors", "publisher", "licence", "licence_url", "url", "snapshot",
      "snapshot_date"], `source ${source.id}`);
    assert.match(source.id, /^[a-z0-9][a-z0-9-]*$/u);
    nonEmpty(source.title, `source ${source.id}.title`);
    assert.ok(Array.isArray(source.authors) && source.authors.length >= 1, `source ${source.id}.authors`);
    assert.equal(source.licence, "CC BY 4.0", `source ${source.id}: only CC BY 4.0 text is adapted`);
    assert.equal(source.licence_url, "https://creativecommons.org/licenses/by/4.0/", `source ${source.id}.licence_url`);
    assert.match(source.url, /^https:\/\//u, `source ${source.id}.url`);
    assert.match(source.snapshot, /^[0-9a-f]{40}$/u, `source ${source.id}.snapshot`);
    assert.match(source.snapshot_date, /^\d{4}-\d{2}-\d{2}$/u);
    assert.ok(source.snapshot_date < "2026-03-19", `source ${source.id}: the OpenStax snapshot must predate 19.03.2026`);
    sources.set(source.id, source);
  }
  return sources;
}

export function validateOrigin(origin, sources, path) {
  assertExactKeys(origin, ["mode", "source", "modules"], `${path}.origin`);
  assert.ok(["adapted", "own"].includes(origin.mode), `${path}.origin.mode`);
  if (origin.mode === "own") {
    assert.equal(origin.source, null, `${path}.origin.source must be null for own work`);
    assert.deepEqual(origin.modules, [], `${path}.origin.modules must be empty for own work`);
    return;
  }
  assert.ok(sources.has(origin.source), `${path}.origin.source: unknown source ${origin.source}`);
  assert.ok(Array.isArray(origin.modules) && origin.modules.length >= 1 && origin.modules.length <= 6,
    `${path}.origin.modules 1..6`);
  for (const moduleId of origin.modules) assert.match(moduleId, /^m\d{4,6}$/u, `${path}.origin.modules: module id`);
}

export function validateRelease(release, subject) {
  assertExactKeys(release, ["schema", "track", "module_key", "version", "title_ru", "title_ky", "level_note_ru",
    "level_note_ky", "syllabus_edition", "syllabus_url", "ky_review"], "release");
  assert.equal(release.schema, "evo.csca.release/0.1");
  assert.equal(release.track, `csca-${subject}`);
  assert.equal(release.module_key, `csca-${subject}`);
  assert.equal(release.version, RELEASE_VERSION);
  pair(release, "title", "release");
  pair(release, "level_note", "release");
  assert.match(release.syllabus_edition, /^\d{4}$/u);
  assert.equal(release.syllabus_url, "https://csca.cn/about/testprep", "only a link to the official syllabus page");
  assert.equal(release.ky_review, "pending");
  return release;
}

export function validateTopics(doc, subject) {
  const { modules: moduleCount } = SCIENCE_SUBJECTS[subject];
  assert.equal(doc.schema, "evo.csca.topics/0.1");
  assert.equal(doc.subject, subject);
  assert.equal(doc.exam_format.calculator, false);
  assert.equal(doc.exam_format.items, MOCK_ITEMS);
  assert.equal(doc.exam_format.items * EXAM_SECONDS_PER_ITEM, doc.exam_format.minutes * 60);
  assert.equal(doc.modules.length, moduleCount, `${subject} has ${moduleCount} syllabus modules`);
  doc.modules.forEach((module, index) => {
    assert.equal(module.module, index + 1);
    pair(module, "title", `module ${module.module}`);
    nonEmpty(module.title_en, `module ${module.module}.title_en`);
    intBetween(module.mock_items_estimate, 1, MOCK_ITEMS, `module ${module.module}.mock_items_estimate`);
  });
  assert.equal(doc.modules.reduce((sum, m) => sum + m.mock_items_estimate, 0), MOCK_ITEMS, "mock weights sum to 48");
  const points = new Map();
  for (const point of doc.syllabus_points) {
    assertExactKeys(point, ["point", "module", "label_ru", "label_ky", "label_en"], `point ${point.point}`);
    assert.match(point.point, /^[1-5]\.[1-9]$/u);
    assert.equal(Number(point.point.split(".")[0]), point.module);
    pair(point, "label", `point ${point.point}`);
    assert.ok(!points.has(point.point));
    points.set(point.point, point);
  }
  for (const section of doc.modules) {
    const own = doc.syllabus_points.filter((p) => p.module === section.module).map((p) => p.point);
    assert.deepEqual(own, own.map((_, i) => `${section.module}.${i + 1}`), `points of module ${section.module}`);
  }
  const topics = new Map();
  doc.topics.forEach((topic, index) => {
    const path = `topic ${topic.topic_key}`;
    assertExactKeys(topic, ["topic_key", "order", "module", "syllabus_point", "title_ru", "title_ky", "title_en",
      "syllabus_fit", "lessons_planned", "mock_items_estimate", "likely_gap_kg_kz"], path);
    assert.match(topic.topic_key, new RegExp(`^m${topic.module}-[a-z0-9][a-z0-9-]{0,70}$`, "u"));
    assert.equal(topic.order, index + 1, `${path}.order`);
    assert.equal(points.get(topic.syllabus_point)?.module, topic.module, `${path}.syllabus_point`);
    pair(topic, "title", path);
    assert.ok(["explicit", "implied"].includes(topic.syllabus_fit));
    assert.equal(topic.lessons_planned, 1);
    intBetween(topic.mock_items_estimate, 0, MOCK_ITEMS, `${path}.mock_items_estimate`);
    assert.equal(typeof topic.likely_gap_kg_kz, "boolean");
    assert.ok(!topics.has(topic.topic_key));
    topics.set(topic.topic_key, topic);
  });
  for (const point of points.keys()) {
    assert.ok(doc.topics.some((topic) => topic.syllabus_point === point), `no topic for syllabus point ${point}`);
  }
  for (const section of doc.modules) {
    const sum = doc.topics.filter((t) => t.module === section.module).reduce((s, t) => s + t.mock_items_estimate, 0);
    assert.equal(sum, section.mock_items_estimate, `topic weights of module ${section.module}`);
  }
  return { doc, points, topics };
}

const ITEM_KEYS = ["item_key", "topic_key", "syllabus_point", "skill", "difficulty", "pool", "est_seconds",
  "figure_key", "stem_en", "options", "answer_index", "solution_ru", "solution_ky", "terms", "status", "origin"];

function checkTerms(terms, path) {
  assert.ok(Array.isArray(terms) && terms.length >= 1 && terms.length <= 6, `${path} length 1..6`);
  terms.forEach((term, i) => {
    assertExactKeys(term, ["en", "ru", "ky"], `${path}[${i}]`);
    for (const lang of ["en", "ru", "ky"]) {
      nonEmpty(term[lang], `${path}[${i}].${lang}`);
      checkPlain(term[lang], `${path}[${i}].${lang}`, { english: lang === "en" });
    }
  });
}

function assertBalanced(text, path) {
  for (const problem of unbalancedEquations(text)) {
    assert.fail(`${path}: unbalanced equation "${problem.equation}" (${problem.left} vs ${problem.right})`);
  }
}

export function validateItem(item, { subject, topics, figures, sources }) {
  const path = `item ${item.item_key}`;
  assertExactKeys(item, ITEM_KEYS, path, ["unbalanced_ok"]);
  assert.ok(item.unbalanced_ok === undefined || item.unbalanced_ok === true, `${path}.unbalanced_ok is true or absent`);
  const topic = topics.get(item.topic_key);
  assert.ok(topic, `${path}: unknown topic ${item.topic_key}`);
  const slug = item.topic_key.replace(/^m\d-/u, "");
  assert.match(item.item_key, new RegExp(`^csca-${subject}-${slug}-\\d{3}$`, "u"), `${path}: key csca-${subject}-${slug}-NNN`);
  assert.equal(item.syllabus_point, topic.syllabus_point, `${path}.syllabus_point`);
  assert.match(item.skill, /^[a-z0-9][a-z0-9-]{0,63}$/u, `${path}.skill`);
  intBetween(item.difficulty, 1, 3, `${path}.difficulty`);
  assert.ok(["lesson", "practice", "diagnostic", "mock"].includes(item.pool), `${path}.pool`);
  intBetween(item.est_seconds, 20, 240, `${path}.est_seconds`);
  assert.ok(item.figure_key === null || figures.has(item.figure_key), `${path}.figure_key: unknown figure`);
  checkText(item.stem_en, `${path}.stem_en`, { english: true });
  assert.ok(item.stem_en.length <= 600, `${path}.stem_en is longer than 600 characters`);
  checkNoCalculator(item.stem_en, `${path}.stem_en`);
  assert.ok(Array.isArray(item.options) && item.options.length === 4, `${path}: exactly 4 options`);
  assert.deepEqual(item.options.map((o) => o.id), ["a", "b", "c", "d"], `${path}: option ids a..d`);
  assert.equal(new Set(item.options.map((o) => o.label.trim())).size, 4, `${path}: option labels differ`);
  intBetween(item.answer_index, 0, 3, `${path}.answer_index`);
  item.options.forEach((option, index) => {
    const at = `${path}.options[${option.id}]`;
    assertExactKeys(option, ["id", "label", "explain_ru", "explain_ky"], at);
    checkText(option.label, `${at}.label`, { english: true });
    checkNoCalculator(option.label, `${at}.label`);
    checkText(option.explain_ru, `${at}.explain_ru`);
    checkText(option.explain_ky, `${at}.explain_ky`);
    const correct = index === item.answer_index;
    assert.equal(option.explain_ru.startsWith("Верно:"), correct, `${at}.explain_ru: «Верно:» only on the correct option`);
    assert.equal(option.explain_ru.startsWith("Неверно:"), !correct, `${at}.explain_ru: «Неверно:» on a wrong option`);
    assert.equal(option.explain_ky.startsWith("Туура:"), correct, `${at}.explain_ky: «Туура:» only on the correct option`);
    assert.equal(option.explain_ky.startsWith("Туура эмес:"), !correct, `${at}.explain_ky: «Туура эмес:» on a wrong one`);
    assert.ok(!/^(all|none) of (the )?(above|these)/iu.test(option.label.trim()), `${at}: no «all/none of the above»`);
    if (correct && !item.unbalanced_ok) {
      assertBalanced(option.label, `${at}.label`);
      assertBalanced(option.explain_ru, `${at}.explain_ru`);
      assertBalanced(option.explain_ky, `${at}.explain_ky`);
    }
  });
  assert.ok(Array.isArray(item.solution_ru) && item.solution_ru.length >= 1 && item.solution_ru.length <= 8,
    `${path}.solution_ru 1..8 steps`);
  assert.equal(item.solution_ky.length, item.solution_ru.length, `${path}: RU and KY solutions have equal steps`);
  for (const [field, steps] of [["solution_ru", item.solution_ru], ["solution_ky", item.solution_ky]]) {
    steps.forEach((step, i) => {
      checkText(step, `${path}.${field}[${i}]`);
      if (!item.unbalanced_ok) assertBalanced(step, `${path}.${field}[${i}]`);
    });
  }
  checkTerms(item.terms, `${path}.terms`);
  assert.equal(item.status, "draft", `${path}.status`);
  validateOrigin(item.origin, sources, path);
  // The database limits the whole item body; keep a margin for the keys around these fields.
  const body = JSON.stringify([item.stem_en, item.options, item.solution_ru, item.solution_ky, item.terms]);
  assert.ok(Buffer.byteLength(body, "utf8") <= 15000, `${path}: item text over 15000 bytes`);
  return item;
}

const LESSON_KEYS = ["schema", "lesson_key", "subject", "topic_key", "syllabus_point", "order_in_topic", "kind",
  "est_minutes", "title_ru", "title_ky", "title_en", "goal_ru", "goal_ky", "prerequisites", "blocks",
  "check_items", "practice_items", "status", "origin"];

export function validateLesson(lesson, { subject, topics, items, figures, sources }) {
  const path = `lesson ${lesson.lesson_key}`;
  assertExactKeys(lesson, LESSON_KEYS, path);
  assert.equal(lesson.schema, "evo.csca.lesson/0.1");
  assert.equal(lesson.subject, subject);
  const topic = topics.get(lesson.topic_key);
  assert.ok(topic, `${path}: unknown topic`);
  assert.equal(lesson.lesson_key, `csca-${subject}-${lesson.topic_key}-l1`, `${path}.lesson_key`);
  assert.equal(lesson.syllabus_point, topic.syllabus_point);
  assert.equal(lesson.order_in_topic, 1);
  assert.equal(lesson.kind, "lesson");
  intBetween(lesson.est_minutes, 5, 45, `${path}.est_minutes`);
  for (const key of ["goal_ru", "goal_ky"]) checkText(lesson[key], `${path}.${key}`);
  for (const key of ["title_ru", "title_ky"]) checkPlain(lesson[key], `${path}.${key}`);
  checkPlain(lesson.title_en, `${path}.title_en`, { english: true });
  assert.ok(lesson.prerequisites.length <= 6, `${path}: at most 6 prerequisites`);
  for (const prerequisite of lesson.prerequisites) {
    assert.ok(topics.get(prerequisite)?.order < topic.order, `${path}: prerequisite ${prerequisite} must be earlier`);
  }
  assert.ok(Array.isArray(lesson.blocks) && lesson.blocks.length >= 4 && lesson.blocks.length <= 24, `${path}.blocks 4..24`);
  const stems = new Set([...items.values()].map((item) => item.stem_en));
  const figureKeys = lesson.blocks.flatMap((block, i) => {
    assert.notEqual(block.kind, "interactive", `${path}: science lessons have no interactive widgets`);
    return validateBlock(block, figures, stems, `${path}.blocks[${i}]`);
  });
  lesson.blocks.forEach((block, i) => {
    if (block.kind === "pitfalls") return;
    const texts = [];
    const collect = (value) => {
      if (typeof value === "string") texts.push(value);
      else if (value && typeof value === "object") Object.values(value).forEach(collect);
    };
    collect(block);
    texts.forEach((text) => assertBalanced(text, `${path}.blocks[${i}]`));
  });
  assert.ok(lesson.blocks.some((block) => block.kind === "example"), `${path}: at least one worked example`);
  assert.ok(lesson.blocks.some((block) => block.kind === "terms"), `${path}: a terms block`);
  assert.ok(Buffer.byteLength(JSON.stringify(lesson.blocks), "utf8") <= 65536, `${path}: theory over 64 KB`);
  assert.ok(lesson.check_items.length >= 3 && lesson.check_items.length <= 5, `${path}: 3..5 check items`);
  assert.ok(lesson.practice_items.length >= PRACTICE_MIN && lesson.practice_items.length <= 15,
    `${path}: at least ${PRACTICE_MIN} practice items`);
  for (const [list, pool] of [[lesson.check_items, "lesson"], [lesson.practice_items, "practice"]]) {
    for (const key of list) {
      const item = items.get(key);
      assert.ok(item, `${path}: unknown item ${key}`);
      assert.equal(item.pool, pool, `${path}: ${key} must be in pool ${pool}`);
      assert.equal(item.topic_key, lesson.topic_key, `${path}: ${key} belongs to another topic`);
    }
  }
  assert.equal(lesson.status.ky_review, "pending", `${path}.status.ky_review`);
  validateOrigin(lesson.origin, sources, path);
  return { lesson, figureKeys };
}

export function validateFigure(meta, svg, path) {
  assertExactKeys(meta, ["figure_key", "view_box", "alt_ru", "alt_ky", "alt_en"], path);
  assert.match(meta.figure_key, /^[a-z0-9][a-z0-9-]{0,79}$/u, `${path}.figure_key`);
  checkSvg(svg, meta.view_box, path);
  pair(meta, "alt", path);
  nonEmpty(meta.alt_en, `${path}.alt_en`);
  checkPlain(meta.alt_ru, `${path}.alt_ru`);
  checkPlain(meta.alt_ky, `${path}.alt_ky`);
  checkPlain(meta.alt_en, `${path}.alt_en`, { english: true });
  for (const field of ["alt_ru", "alt_ky", "alt_en"]) assert.ok(meta[field].length <= 1000, `${path}.${field}: 1000 characters`);
}

// ---------------------------------------------------------------------------
// Loading.
// ---------------------------------------------------------------------------
function jsonFiles(dir) {
  const full = resolve(root, dir);
  return existsSync(full) ? readdirSync(full).filter((name) => name.endsWith(".json")).sort().map((name) => `${dir}/${name}`) : [];
}

function loadFrame(subject, readText) {
  const dir = subjectDir(subject);
  const read = (name) => JSON.parse(readText(`${dir}/${name}`));
  const release = validateRelease(read("release.json"), subject);
  const { doc: topicsDoc, points, topics } = validateTopics(read("topics.json"), subject);
  const sources = validateSources(read("sources.json"));
  const formsDoc = read("forms.json");
  return { release, topicsDoc, points, topics, sources, formsDoc };
}

export function loadScienceContent(subject, readText = (name) => readFileSync(resolve(root, name), "utf8")) {
  assert.ok(SCIENCE_SUBJECTS[subject], `unknown subject ${subject}`);
  const dir = subjectDir(subject);
  const stamped = {};
  const read = (name) => {
    const raw = readText(name);
    stamped[name] = raw;
    return raw;
  };
  const frame = loadFrame(subject, read);
  const { topics, sources } = frame;

  const figureMetas = [];
  for (const name of jsonFiles(`${dir}/figures`)) {
    const meta = JSON.parse(read(name));
    const svg = read(`${dir}/figures/${meta.figure_key}.svg`);
    validateFigure(meta, svg, `figure ${meta.figure_key}`);
    figureMetas.push({ meta, svg });
  }
  const figures = validateFigures({
    schema: "evo.csca.figures/0.1", palette_light: PALETTE_LIGHT, palette_dark: PALETTE_DARK, ky_review: "pending",
    figures: figureMetas.map(({ meta, svg }) => ({
      ...meta, file: `figures/${meta.figure_key}.svg`, bytes: Buffer.byteLength(svg, "utf8"),
      sha256: createHash("sha256").update(svg, "utf8").digest("hex"), used_by: [],
    })),
  }, (file) => figureMetas.find(({ meta }) => file === `figures/${meta.figure_key}.svg`).svg);

  const items = new Map();
  const formOfMockItem = new Map();
  for (const name of jsonFiles(`${dir}/items`)) {
    const doc = JSON.parse(read(name));
    assert.equal(doc.schema, "evo.csca.science.items/0.1", `${name}.schema`);
    const file = name.split("/").at(-1);
    for (const item of doc.items) {
      validateItem(item, { subject, topics, figures, sources });
      assert.ok(!items.has(item.item_key), `duplicate item ${item.item_key} (${name})`);
      const expected = file.startsWith("diagnostic") ? ["diagnostic"] : file.startsWith("mock") ? ["mock"] : ["lesson", "practice"];
      assert.ok(expected.includes(item.pool), `${name}: ${item.item_key} has pool ${item.pool}`);
      if (item.pool === "mock") {
        const form = /^mock([12])-/u.exec(file);
        assert.ok(form, `${name}: mock items live in mock1-*.json or mock2-*.json`);
        formOfMockItem.set(item.item_key, Number(form[1]));
      }
      items.set(item.item_key, item);
    }
  }
  const stems = new Map();
  for (const item of items.values()) {
    // The same wording is allowed only with a different figure.
    const stem = `${item.figure_key} ${item.stem_en.replace(/\s+/gu, " ").trim().toLowerCase()}`;
    assert.ok(!stems.has(stem), `the same stem in ${stems.get(stem)} and ${item.item_key}`);
    stems.set(stem, item.item_key);
  }

  const lessons = jsonFiles(`${dir}/lessons`)
    .map((name) => validateLesson(JSON.parse(read(name)), { subject, topics, items, figures, sources }));
  assert.deepEqual(lessons.map(({ lesson }) => lesson.topic_key).sort(), [...topics.keys()].sort(),
    "every topic has exactly one lesson");

  const byTopic = (a, b) => topics.get(items.get(a).topic_key).order - topics.get(items.get(b).topic_key).order
    || a.localeCompare(b);
  const forms = frame.formsDoc.forms.map((form) => {
    assertExactKeys(form, ["form_key", "kind", "duration_seconds", "allow_early_finish", "title_ru", "title_ky",
      "intro_ru", "intro_ky"], `form ${form.form_key}`);
    const match = new RegExp(`^csca-${subject}-(diagnostic|mock)-(\\d)$`, "u").exec(form.form_key);
    assert.ok(match && match[1] === form.kind, `form ${form.form_key}: key names the kind`);
    const keys = [...items.values()]
      .filter((item) => item.pool === form.kind && (form.kind === "diagnostic" || formOfMockItem.get(item.item_key) === Number(match[2])))
      .map((item) => item.item_key).sort(byTopic);
    const size = form.kind === "mock" ? MOCK_ITEMS : DIAGNOSTIC_ITEMS;
    assert.equal(keys.length, size, `form ${form.form_key}: ${size} items, found ${keys.length}`);
    for (const key of ["title_ru", "title_ky", "intro_ru", "intro_ky"]) checkText(form[key], `form ${form.form_key}.${key}`);
    for (const key of ["intro_ru", "intro_ky"]) {
      assert.ok(form[key].startsWith(`${size} `), `form ${form.form_key}.${key} starts with the item count`);
    }
    if (form.kind === "mock") {
      assert.equal(form.allow_early_finish, false);
      assert.equal(form.duration_seconds, size * EXAM_SECONDS_PER_ITEM);
      for (const section of frame.topicsDoc.modules) {
        const count = keys.filter((key) => topics.get(items.get(key).topic_key).module === section.module).length;
        assert.equal(count, section.mock_items_estimate, `form ${form.form_key}: module ${section.module} items`);
      }
    } else {
      assert.ok(form.duration_seconds >= size * 60 && form.duration_seconds <= 7200);
      for (const section of frame.topicsDoc.modules) {
        assert.ok(keys.some((key) => topics.get(items.get(key).topic_key).module === section.module),
          `form ${form.form_key}: module ${section.module} is missing`);
      }
    }
    return { ...form, item_keys: keys };
  });
  assert.deepEqual(forms.map((form) => form.kind).sort(), ["diagnostic", ...Array(MOCK_FORMS).fill("mock")],
    "one diagnostic and two mock tests");

  const used = new Map();
  const use = (key, where) => {
    assert.ok(!used.has(key), `item ${key} is used twice (${used.get(key)} and ${where})`);
    used.set(key, where);
  };
  for (const { lesson } of lessons) {
    lesson.check_items.forEach((key) => use(key, lesson.lesson_key));
    lesson.practice_items.forEach((key) => use(key, `${lesson.lesson_key} practice`));
  }
  for (const form of forms) form.item_keys.forEach((key) => use(key, form.form_key));
  for (const key of items.keys()) assert.ok(used.has(key), `item ${key} is not used anywhere`);

  const letters = [0, 0, 0, 0];
  for (const item of items.values()) letters[item.answer_index] += 1;
  letters.forEach((count, i) => assert.ok(count >= Math.floor(items.size * 0.2) && count <= Math.ceil(items.size * 0.3),
    `answer letter ${"abcd"[i]} used ${count} of ${items.size}`));

  for (const key of figures.keys()) {
    assert.ok([...items.values()].some((item) => item.figure_key === key)
      || lessons.some(({ figureKeys }) => figureKeys.includes(key)), `figure ${key} is not used`);
  }
  return { ...frame, figures, items, lessons, forms, stamped };
}

// ---------------------------------------------------------------------------
// SQL.
// ---------------------------------------------------------------------------
export function generateScienceSeed(subject) {
  const content = loadScienceContent(subject);
  const { release, items, stamped } = content;
  const { moduleRow, topicRows, figureRows, itemRows, lessonRows, exerciseRows, formRows } = buildRows(content);
  const moduleId = sqlString(moduleRow.id);
  const provenance = (key) => (items.get(key).origin.mode === "adapted" ? "'adapted_cc_by'" : "'evo_authored'");
  const statements = [
    insert("platform_private.learning_modules", ["id", "module_key", "version", "track", "metadata"], [[
      moduleId, sqlString(moduleRow.module_key), sqlString(moduleRow.version), sqlString(moduleRow.track),
      jsonbLiteral(moduleRow.metadata)]]),
    insert("platform_private.learning_topics", ["id", "module_id", "topic_key", "order_index", "metadata"],
      topicRows.map((r) => [sqlString(r.id), moduleId, sqlString(r.topic_key), String(r.order_index), jsonbLiteral(r.metadata)])),
    ...(figureRows.length ? [insert("platform_private.learning_figures", ["id", "module_id", "figure_key", "svg", "view_box",
      "alt_ru", "alt_ky", "alt_en", "sha256"], figureRows.map((r) => [sqlString(r.id), moduleId, sqlString(r.figure_key),
      sqlString(r.svg), sqlString(r.view_box), sqlString(r.alt_ru), sqlString(r.alt_ky), sqlString(r.alt_en),
      sqlString(r.sha256)]))] : []),
    insert("platform_private.learning_items", ["id", "module_id", "item_key", "topic_key", "syllabus_point", "difficulty",
      "pool", "provenance", "body"], itemRows.map((r) => [sqlString(r.id), moduleId, sqlString(r.item_key),
      sqlString(r.topic_key), sqlString(r.syllabus_point), String(r.difficulty), sqlString(r.pool), provenance(r.item_key),
      jsonbLiteral(r.body)])),
    insert("platform_private.learning_lessons", ["id", "module_id", "lesson_key", "order_index", "metadata", "theory"],
      lessonRows.map((r) => [sqlString(r.id), moduleId, sqlString(r.lesson_key), String(r.order_index),
        jsonbLiteral(r.metadata), jsonbLiteral(r.theory)])),
    insert("platform_private.learning_exercises", ["id", "lesson_id", "exercise_key", "order_index", "exercise_type", "body"],
      exerciseRows.map((r) => [sqlString(r.id), sqlString(r.lesson_id), sqlString(r.exercise_key), String(r.order_index),
        "'item'", jsonbLiteral(r.body)])),
    insert("platform_private.learning_test_forms", ["id", "module_id", "form_key", "kind", "metadata", "duration_seconds",
      "allow_early_finish", "item_keys"], formRows.map((r) => [sqlString(r.id), moduleId, sqlString(r.form_key),
      sqlString(r.kind), jsonbLiteral(r.metadata), String(r.duration_seconds), r.allow_early_finish ? "TRUE" : "FALSE",
      jsonbLiteral(r.item_keys)])),
  ];
  const counts = { topics: topicRows.length, figures: figureRows.length, items: itemRows.length,
    lessons: lessonRows.length, exercises: exerciseRows.length, forms: formRows.length };
  const track = sqlString(release.track);
  const marker = `CSCA_${subject.toUpperCase()}`;
  const failure = (what) => `RAISE EXCEPTION '${marker} seed assertion failed: ${what}'`;
  const count = (table, expected, where = "module_id = seeded") =>
    `  SELECT count(*) INTO n FROM ${table} WHERE ${where};\n  IF n <> ${expected} THEN ${failure(`${table}: expected ${expected}, found %`)}, n; END IF;`;
  const assertions = `DO $seed$
DECLARE
  seeded UUID;
  n INTEGER;
BEGIN
  SELECT id INTO seeded FROM platform_private.learning_modules
    WHERE module_key = ${sqlString(release.module_key)} AND version = ${sqlString(release.version)} AND track = ${track};
  IF seeded IS NULL THEN ${failure("module row is missing")}; END IF;
${count("platform_private.learning_topics", counts.topics)}
${count("platform_private.learning_figures", counts.figures)}
${count("platform_private.learning_items", counts.items)}
${count("platform_private.learning_lessons", counts.lessons)}
${count("platform_private.learning_test_forms", counts.forms)}
${count("platform_private.learning_exercises", counts.exercises, "lesson_id IN (SELECT id FROM platform_private.learning_lessons WHERE module_id = seeded)")}
  -- Every item is used exactly once (lesson check, practice or one test form).
  SELECT count(*) INTO n FROM platform_private.learning_items item WHERE item.module_id = seeded
    AND (SELECT count(*) FROM platform_private.learning_exercises exercise
        JOIN platform_private.learning_lessons lesson ON lesson.id = exercise.lesson_id
        WHERE lesson.module_id = seeded AND exercise.exercise_key = item.item_key)
      + (SELECT count(*) FROM platform_private.learning_test_forms form
        WHERE form.module_id = seeded AND form.item_keys ? item.item_key) <> 1;
  IF n <> 0 THEN ${failure("% items are not used exactly once")}, n; END IF;
  -- Closed until the owner opens the subject (a release row in learning_track_releases).
  IF platform_private.learning_track_open(${track}) THEN ${failure("the track is already open")}; END IF;
END $seed$;`;
  const header = [
    `-- «Подготовка к CSCA: ${subject}» (выпуск ${release.version} модуля ${release.module_key}): immutable content for the`,
    "-- engine of migration 285, generated by scripts/portal/generate-csca-science-seed.mjs from",
    `-- ${subjectDir(subject)}; do not edit SQL content by hand. The track is published closed:`,
    "-- students see it only after the owner's release row in platform_private.learning_track_releases.",
    "-- Items adapted from OpenStax (CC BY 4.0, snapshots before 19.03.2026) have provenance adapted_cc_by;",
    "-- per-lesson and per-item sources are in the content files. Answer keys and разборы live only in",
    "-- platform_private. KY text and the subject matter await human review.",
    ...Object.keys(stamped).sort().map((name) => `-- ${name} sha256: ${createHash("sha256").update(stamped[name]).digest("hex")}`),
  ];
  return [header.join("\n"), "BEGIN;", `SELECT '${marker}_CONTENT_SEED_START' AS seed_marker;`, ...statements, assertions,
    `SELECT '${marker}_CONTENT_SEED_ASSERTED' AS seed_marker;`, "NOTIFY pgrst, 'reload schema';", "COMMIT;"].join("\n\n") + "\n";
}

export function migrationPath(subject) {
  const found = migrationFiles().filter((name) => name.endsWith(migrationSuffix(subject)));
  assert.ok(found.length <= 1, `more than one migration ends with ${migrationSuffix(subject)}`);
  return found.length ? resolve(root, MIGRATIONS_DIR, found[0]) : null;
}

// ---------------------------------------------------------------------------
// Lint: some files only, every problem listed (for content writers).
// ---------------------------------------------------------------------------
function lint(subject, files) {
  const readText = (name) => readFileSync(resolve(root, name), "utf8");
  const errors = [];
  const attempt = (label, work) => {
    try {
      return work();
    } catch (error) {
      errors.push(`${label}: ${error.message.split("\n")[0]}`);
      return null;
    }
  };
  const { topics, sources } = loadFrame(subject, readText);
  const dir = subjectDir(subject);
  const figures = new Map();
  for (const name of jsonFiles(`${dir}/figures`)) {
    const key = name.split("/").at(-1).replace(/\.json$/u, "");
    const valid = attempt(name, () => {
      const meta = JSON.parse(readText(name));
      const svg = readText(`${dir}/figures/${meta.figure_key}.svg`);
      validateFigure(meta, svg, `figure ${meta.figure_key}`);
      figures.set(meta.figure_key, meta);
      return true;
    });
    // A broken figure is still known by its key, so the items that use it are not reported twice.
    if (!valid) figures.set(key, {});
  }
  const paths = files.map((file) => relative(root, resolve(file)));
  const items = new Map();
  for (const name of paths.filter((p) => p.includes("/items/"))) {
    const doc = attempt(name, () => JSON.parse(readText(name)));
    if (!doc) continue;
    attempt(name, () => assert.equal(doc.schema, "evo.csca.science.items/0.1"));
    for (const item of doc.items ?? []) {
      attempt(name, () => validateItem(item, { subject, topics, figures, sources }));
      if (items.has(item.item_key)) errors.push(`${name}: duplicate item ${item.item_key}`);
      items.set(item.item_key, item);
    }
  }
  for (const name of paths.filter((p) => p.includes("/lessons/"))) {
    attempt(name, () => validateLesson(JSON.parse(readText(name)), { subject, topics, items, figures, sources }));
  }
  for (const name of paths.filter((p) => p.includes("/figures/") && p.endsWith(".json"))) {
    attempt(name, () => {
      const meta = JSON.parse(readText(name));
      validateFigure(meta, readText(name.replace(/\.json$/u, ".svg")), name);
    });
  }
  const letters = [0, 0, 0, 0];
  for (const item of items.values()) letters[item.answer_index] += 1;
  return { errors, items: items.size, letters };
}

export function scienceStats(content) {
  const items = [...content.items.values()];
  const count = (predicate) => items.filter(predicate).length;
  return {
    topics: content.topics.size,
    lessons: content.lessons.length,
    figures: content.figures.size,
    items: items.length,
    check: count((i) => i.pool === "lesson"),
    practice: count((i) => i.pool === "practice"),
    diagnostic: count((i) => i.pool === "diagnostic"),
    mock: count((i) => i.pool === "mock"),
    adapted: count((i) => i.origin.mode === "adapted"),
    adaptedLessons: content.lessons.filter(({ lesson }) => lesson.origin.mode === "adapted").length,
  };
}

function main() {
  const [subject, mode, ...rest] = process.argv.slice(2);
  assert.ok(SCIENCE_SUBJECTS[subject], "Usage: generate-csca-science-seed.mjs physics|chemistry [--check|--write|--stats|--lint files…]");
  if (mode === "--lint") {
    const report = lint(subject, rest);
    for (const error of report.errors) process.stdout.write(`ERROR ${error}\n`);
    process.stdout.write(`${report.errors.length} errors, ${report.items} items, answer letters a..d: ${report.letters.join(" ")}\n`);
    process.exitCode = report.errors.length ? 1 : 0;
    return;
  }
  if (mode === "--stats") {
    process.stdout.write(`${JSON.stringify(scienceStats(loadScienceContent(subject)))}\n`);
    return;
  }
  const sql = generateScienceSeed(subject);
  const existing = migrationPath(subject);
  if (mode === "--check") {
    assert.ok(existing, `the migration *${migrationSuffix(subject)} is missing`);
    assert.equal(readFileSync(existing, "utf8"), sql, `the ${subject} migration differs from the content sources`);
    process.stdout.write(`CSCA ${subject} seed: exact match\n`);
  } else if (mode === "--write") {
    const next = String(Number(migrationFiles().at(-1).slice(0, 3)) + 1).padStart(3, "0");
    const target = existing ?? resolve(root, MIGRATIONS_DIR, `${next}${migrationSuffix(subject)}`);
    writeFileSync(target, sql, "utf8");
    process.stdout.write(`Generated ${relative(root, target)}\n`);
  } else {
    assert.equal(mode, undefined, `unknown option ${mode}`);
    process.stdout.write(sql);
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) main();
