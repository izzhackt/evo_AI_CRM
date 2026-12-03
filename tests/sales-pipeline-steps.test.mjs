// Шаги «Воронки продаж» из файла (уровень 1, тот же шаблон, что у «Воронки поступления», 03.12.2026): файл
// src/content/pipelines/sales/default.json, строгий разбор, один шов для слов и защита от расхождения с базой.
// Базы здесь нет: миграции читаются как текст.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import { PLATFORM_SALES_STAGES } from "../src/lib/platform-sales-contract.ts";
import {
  SALES_PIPELINE_STEP_KEYS,
  SALES_STAGE_TITLE,
  parseSalesPipelineFile,
  salesPipelineSteps,
  salesStage,
} from "../src/lib/sales-pipeline-steps.ts";
import { SALES_BOARD_STAGES } from "../src/lib/v3/sales-stage.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const file = () => JSON.parse(read("src/content/pipelines/sales/default.json"));

test("one file, today's seven columns and words, unchanged", () => {
  assert.deepEqual(readdirSync(new URL("../src/content/pipelines/sales/", import.meta.url)).sort(), ["SCHEMA.md", "default.json"]);
  assert.deepEqual(salesPipelineSteps().map((step) => ({ ...step })), [
    ["new", "Новый"], ["contacting", "Связались"], ["qualified", "Квалифицирован"], ["meeting_scheduled", "Встреча назначена"],
    ["meeting_completed", "Встреча проведена"], ["potential", "Потенциальный клиент"], ["handed_off", "Переданы"],
  ].map(([key, label]) => ({ key, label })));
  assert.deepEqual([...SALES_PIPELINE_STEP_KEYS], [...SALES_BOARD_STAGES], "the board columns");
  assert.deepEqual(Object.keys(SALES_STAGE_TITLE), [...SALES_BOARD_STAGES]);
  assert.equal(salesStage("qualified"), "Квалифицирован");
  assert.equal(salesStage("closed"), null, "a lifecycle word is not a stage");
  assert.equal(salesStage("constructor"), null);
  assert.equal(salesStage(null), null);
});

test("a label is one line in the file", () => {
  const lines = read("src/content/pipelines/sales/default.json").split("\n");
  for (const step of file().steps) {
    assert.equal(lines.filter((line) => line.trim() === `"label": ${JSON.stringify(step.label)}`).length, 1, step.label);
  }
});

test("the strict parser refuses a bad file: the set and order are the database rule, only labels change", () => {
  const bad = (mutate) => {
    const copy = structuredClone(file());
    mutate(copy);
    return () => parseSalesPipelineFile(copy);
  };
  assert.doesNotThrow(() => parseSalesPipelineFile(file()));
  assert.throws(bad((copy) => { copy.extra = 1; }), /unknown key extra/u);
  assert.throws(bad((copy) => { copy.schemaVersion = 2; }), /schemaVersion: not 1/u);
  assert.throws(bad((copy) => { copy.pipeline = "admissions"; }), /pipeline: not sales/u);
  assert.throws(bad((copy) => { copy.steps.pop(); }), /not 7 steps/u);
  assert.throws(bad((copy) => { copy.steps.reverse(); }), /not new/u);
  assert.throws(bad((copy) => { copy.steps[2].key = "won"; }), /not qualified/u);
  assert.throws(bad((copy) => { copy.steps[0].label = ""; }), /\.label: empty/u);
  assert.throws(bad((copy) => { copy.steps[0].label = "Новый "; }), /\.label: empty/u);
  assert.throws(bad((copy) => { copy.steps[1].label = copy.steps[0].label; }), /duplicate label/u);
  assert.throws(bad((copy) => { copy.steps[0].tab = "admission"; }), /unknown key tab/u);
});

test("drift guard: the six working keys equal the database CHECK (086) and the funnel order (210, 247)", () => {
  const keys = (sql) => [...sql.matchAll(/'([a-z_]+)'/gu)].map(([, key]) => key);
  const check = read("supabase/migrations/086_platform_sales_workflow.sql")
    .match(/ADD CONSTRAINT leads_u4_stage_key_check CHECK \(\s*stage_key IN \(([\s\S]*?)\)\s*\)/u)?.[1] ?? "";
  assert.deepEqual(keys(check), [...PLATFORM_SALES_STAGES], "086 CHECK");
  for (const name of ["210_platform_current_sales_funnel.sql", "247_platform_sales_one_truth.sql"]) {
    const order = [...read(`supabase/migrations/${name}`).matchAll(/\((\d), '([a-z_]+)'\)/gu)].map(([, at, key]) => [Number(at), key]);
    const funnel = order.filter(([, key]) => PLATFORM_SALES_STAGES.includes(key)).sort((a, b) => a[0] - b[0]).map(([, key]) => key);
    assert.deepEqual(funnel, [...PLATFORM_SALES_STAGES], name);
  }
  // CHECK не переопределён позже: иначе тест сверял бы устаревший список.
  const later = readdirSync(new URL("../supabase/migrations/", import.meta.url))
    .filter((name) => /^\d{3}_/u.test(name) && Number(name.slice(0, 3)) > 86)
    .filter((name) => /leads_u4_stage_key_check|leads_stage_key_check/u.test(read(`supabase/migrations/${name}`)));
  assert.deepEqual(later, []);
});

test("one seam: no screen keeps its own dictionary of sales stage words", () => {
  const roots = ["src/app", "src/components", "src/lib"];
  const offenders = [];
  for (const root of roots) {
    for (const entry of readdirSync(new URL(`../${root}`, import.meta.url), { recursive: true })) {
      const path = `${root}/${String(entry).split("\\").join("/")}`;
      if (!/\.(tsx?)$/u.test(path) || path === "src/lib/sales-pipeline-steps.ts") continue;
      const source = read(path);
      if (/"Встреча назначена"|"Потенциальный клиент"|"Квалифицирован"/u.test(source)) offenders.push(path);
    }
  }
  assert.deepEqual(offenders, []);
  assert.doesNotMatch(read("src/lib/v3/wording.ts"), /export const (?:SALES_STAGE_TITLE|salesStage)\b/u);
});
