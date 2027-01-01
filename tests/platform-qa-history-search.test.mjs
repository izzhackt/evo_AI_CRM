// Поиск доски продаж ищет по названиям источника и колонки, а названия на экране живут в TypeScript. Тест сводит обе
// стороны: словари функций поиска в последних миграциях и то, что показывает CRM. Разошлись — добавить миграцию.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

import { SALES_UNSORTED_TITLE, salesPipelineSteps } from "../src/lib/sales-pipeline-steps.ts";
import { LEAD_SOURCE_KEYS, source } from "../src/lib/v3/wording.ts";

const directory = new URL("../supabase/migrations/", import.meta.url);
const migrations = readdirSync(directory).filter((name) => name.endsWith(".sql")).sort()
  .map((name) => readFileSync(new URL(name, directory), "utf8"));

/** Пары `WHEN 'код' THEN 'слово'` последнего определения функции. */
function latestWords(name) {
  const definition = new RegExp(`CREATE (?:OR REPLACE )?FUNCTION platform_private\\.${name}\\([\\s\\S]*?\\$\\$([\\s\\S]*?)\\$\\$`, "u");
  const body = migrations.map((text) => definition.exec(text)?.[1]).filter(Boolean).at(-1);
  assert.ok(body, `no definition of ${name}`);
  return Object.fromEntries([...body.matchAll(/WHEN '([^']+)' THEN '([^']*)'/gu)].map(([, key, word]) => [key, word]));
}

test("the board search knows every source by the word the card shows", () => {
  assert.deepEqual(latestWords("sales_search_source_word"),
    Object.fromEntries(LEAD_SOURCE_KEYS.map((key) => [key, source(key)])));
});

test("the board search knows every column by its title, «Неразобранное» included", () => {
  assert.deepEqual(latestWords("sales_search_column_word"), {
    ...Object.fromEntries(salesPipelineSteps().map((step) => [step.key, step.label])),
    unsorted: SALES_UNSORTED_TITLE,
  });
});
