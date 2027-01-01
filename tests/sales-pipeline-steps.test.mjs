// Шаги «Воронки продаж» из файла (уровень 1, тот же шаблон, что у «Воронки поступления», 03.12.2026): файл
// src/content/pipelines/sales/default.json, строгий разбор, один шов для слов и защита от расхождения с базой.
// Базы здесь нет: миграции читаются как текст.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import { PLATFORM_SALES_PAST_STAGES, PLATFORM_SALES_STAGES } from "../src/lib/platform-sales-contract.ts";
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

test("one file, the columns and words of the amoCRM funnel (owner, 25.12.2026) and «Переданы»", () => {
  assert.deepEqual(readdirSync(new URL("../src/content/pipelines/sales/", import.meta.url)).sort(), ["SCHEMA.md", "default.json"]);
  assert.deepEqual(salesPipelineSteps().map((step) => ({ ...step })), [
    ["new", "Лид распределён"], ["no_answer", "Недозвон"], ["qualified", "Лид квалифицирован"], ["region", "Регион"],
    ["meeting_scheduled", "Назначена встреча"], ["meeting_completed", "Встреча проведена"], ["meeting_no_show", "Не пришёл на встречу"],
    ["potential", "Потенциальные лиды"], ["partnership", "Сотрудничество"], ["handed_off", "Переданы"],
  ].map(([key, label]) => ({ key, label })));
  assert.deepEqual([...SALES_PIPELINE_STEP_KEYS], [...SALES_BOARD_STAGES], "the board columns");
  assert.deepEqual(Object.keys(SALES_STAGE_TITLE), [...SALES_BOARD_STAGES]);
  assert.equal(salesStage("qualified"), "Лид квалифицирован");
  assert.equal(salesStage("contacting"), "Связались", "the removed step keeps its word in the lead history");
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
  assert.throws(bad((copy) => { copy.steps.pop(); }), /not 10 steps/u);
  assert.throws(bad((copy) => { copy.steps.reverse(); }), /not new/u);
  assert.throws(bad((copy) => { copy.steps[2].key = "won"; }), /not qualified/u);
  assert.throws(bad((copy) => { copy.steps[0].label = ""; }), /\.label: empty/u);
  assert.throws(bad((copy) => { copy.steps[0].label = "Новый "; }), /\.label: empty/u);
  assert.throws(bad((copy) => { copy.steps[1].label = copy.steps[0].label; }), /duplicate label/u);
  assert.throws(bad((copy) => { copy.steps[0].tab = "admission"; }), /unknown key tab/u);
});

test("drift guard: the working keys equal the database CHECKs, the funnel order and the words of the AI dossier (459)", () => {
  const keys = (sql) => [...sql.matchAll(/'([a-z_]+)'/gu)].map(([, key]) => key);
  const sql = read("supabase/migrations/459_platform_sales_funnel_steps.sql");
  for (const [name, column] of [["leads_u4_stage_key_check", "stage_key"], ["sales_lead_workflow_receipts_desired_stage_key_check", "desired_stage_key"]]) {
    const check = sql.match(new RegExp(`ADD CONSTRAINT ${name} CHECK \\(\\s*${column} IN \\(([\\s\\S]*?)\\)\\s*\\)`, "u"))?.[1] ?? "";
    // Квитанции — история переходов: в них остаётся и убранный «Связались».
    const past = column === "desired_stage_key" ? PLATFORM_SALES_PAST_STAGES : [];
    assert.deepEqual(keys(check).sort(), [...PLATFORM_SALES_STAGES, ...past].sort(), name);
  }
  // Порядок воронки: новый текст функции чисел в 459 и список набора, который ведёт лида по всем шагам в живой базе.
  for (const source of [sql.slice(sql.indexOf("$new$(1, 'new')")), read("supabase/tests/platform_sales_funnel_steps.sql")]) {
    const order = [...source.matchAll(/\((\d+), '([a-z_]+)'\)/gu)].map(([, at, key]) => [Number(at), key]);
    assert.deepEqual(order, PLATFORM_SALES_STAGES.map((key, index) => [index + 1, key]));
  }
  const words = Object.fromEntries([...sql.slice(sql.indexOf("$new$('sales_stage'")).matchAll(/\('sales_stage', '([a-z_]+)', '([^']+)'\)/gu)].map(([, key, word]) => [key, word]));
  assert.deepEqual(words, Object.fromEntries([...PLATFORM_SALES_STAGES, ...PLATFORM_SALES_PAST_STAGES].map((key) => [key, salesStage(key)])), "the dossier words are the board and history words");
  // CHECK не переопределён позже: иначе тест сверял бы устаревший список.
  const later = readdirSync(new URL("../supabase/migrations/", import.meta.url))
    .filter((name) => /^\d{3}_/u.test(name) && Number(name.slice(0, 3)) > 459)
    .filter((name) => /leads_u4_stage_key_check|leads_stage_key_check/u.test(read(`supabase/migrations/${name}`)));
  assert.deepEqual(later, []);
});

test("drift guard: «Маркетинг» counts as qualified every step from «Лид квалифицирован» on (485)", () => {
  const list = read("supabase/migrations/485_platform_marketing_counts.sql").match(/c\.stage_key IN \(([^)]*)\)/u)?.[1] ?? "";
  assert.deepEqual([...list.matchAll(/'([a-z_]+)'/gu)].map(([, key]) => key),
    PLATFORM_SALES_STAGES.slice(PLATFORM_SALES_STAGES.indexOf("qualified")));
  // Функцию не переопределили позже: иначе тест сверял бы устаревший список. «B2B-партнёры» добавляют в выборку только
  // исключение партнёров и список этапов не трогают; отчёты ОП «Директора» (31.12.2026) её только читают, чтобы не заводить
  // второе определение «квалифицирован»: там разрешены чтение из функции и проверка, что она есть, а любое другое
  // упоминание (переопределение, переписывание тела) по-прежнему отказ.
  const reader = /^\d{3}_platform_ai_agent_sales_reports\.sql$/u;
  const reads = /--[^\n]*|FROM platform_private\.marketing_cohort\(|to_regprocedure\('platform_private\.marketing_cohort\(uuid,date,date\)'\) IS NULL/gu;
  const later = readdirSync(new URL("../supabase/migrations/", import.meta.url))
    .filter((name) => /^\d{3}_/u.test(name) && Number(name.slice(0, 3)) > 485)
    .filter((name) => !name.endsWith("_platform_b2b_partners.sql"))
    // Отчёт «Маркетинга» «Директора» только читает выборку (кампании); любое другое упоминание по-прежнему отказ.
    .filter((name) => {
      const sql = read(`supabase/migrations/${name}`);
      const text = name.endsWith("_platform_ai_agent_marketing_report.sql")
        ? sql.replace(/FROM platform_private\.marketing_cohort\(|to_regprocedure\('platform_private\.marketing_cohort\(uuid,date,date\)'\)/gu, "")
        : reader.test(name) ? sql.replace(reads, "") : sql;
      return /marketing_cohort/u.test(text);
    });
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
      if (/"Назначена встреча"|"Потенциальные лиды"|"Лид квалифицирован"/u.test(source)) offenders.push(path);
    }
  }
  assert.deepEqual(offenders, []);
  assert.doesNotMatch(read("src/lib/v3/wording.ts"), /export const (?:SALES_STAGE_TITLE|salesStage)\b/u);
});
