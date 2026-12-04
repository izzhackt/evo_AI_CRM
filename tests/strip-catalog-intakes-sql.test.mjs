import assert from "node:assert/strict";
import test from "node:test";

import { buildSql } from "../scripts/catalog/strip-catalog-intakes-sql.mjs";

// Скрипт публикации новых версий каталога без наборов (срез 3). Выполнение SQL проверено в Postgres вручную; здесь —
// безопасные умолчания печатаемого SQL.
test("the generated SQL is a dry run unless --commit is given", () => {
  const dry = buildSql();
  assert.match(dry, /\nROLLBACK;\n$/u);
  assert.doesNotMatch(dry, /\nCOMMIT;/u);
  assert.match(buildSql({ commit: true }), /\nCOMMIT;\n$/u);
});

test("it refuses to run before migration 393 and writes through the Admin catalogue commands only", () => {
  const sql = buildSql();
  assert.match(sql, /apply migration 393 first/u);
  assert.match(sql, /platform\.stage_university_catalog_publication\(/u);
  assert.match(sql, /platform\.review_university_catalog_publication\(/u);
  assert.doesNotMatch(sql, /UPDATE platform_private\.university_catalog_publications|INSERT INTO platform_private/u, "history is never rewritten");
});

test("an actor membership must be a UUID", () => {
  assert.throws(() => buildSql({ actorMembership: "admin" }), /must be a UUID/u);
  assert.match(buildSql({ actorMembership: "39300000-0000-4000-8000-000000000301" }), /AND m\.id = '39300000-0000-4000-8000-000000000301'/u);
});
