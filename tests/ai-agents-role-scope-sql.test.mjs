// «ИИ-агенты»: чей агент, решает только база (`platform_private.ai_agent_role_keys`, миграции 421 и 492) — своей копии правила у
// приложения нет. Общими остаются каталог агентов и направления кураторов: этот тест сверяет миграцию с каталогом (правило
// владельца «Один источник правды»). Поведение правила — на живой базе: supabase/tests/platform_ai_agent_role_scope.sql и
// supabase/tests/platform_curator_own_scope.sql (их гоняет test-postgres-authorization.sh).
//
//   node --conditions=react-server --experimental-strip-types --test tests/ai-agents-role-scope-sql.test.mjs
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import { AI_AGENT_CATALOG, AI_AGENT_KEYS } from "../src/lib/ai-agents/contract.ts";
import { AI_AGENTS_CURATOR_KEYS } from "../src/lib/server/ai-agents/agent-access.ts";

const sql = readFileSync(new URL("../supabase/migrations/421_platform_ai_agent_role_scope.sql", import.meta.url), "utf8");
const body = (name) => {
  const start = sql.indexOf(`CREATE FUNCTION platform_private.${name}(`);
  assert.ok(start >= 0, name);
  return sql.slice(start, sql.indexOf("\n$$;", start));
};
const keysFn = body("ai_agent_role_keys");

// Агента «Партнёры» добавляет позже своя миграция (ищется по имени — номер временный до слияния): правка списка v_all.
const b2bFile = readdirSync(new URL("../supabase/migrations/", import.meta.url)).find((name) => name.endsWith("_platform_b2b_agent.sql"));
const b2bSql = readFileSync(new URL(`../supabase/migrations/${b2bFile}`, import.meta.url), "utf8");
const patch = b2bSql.match(/a\d+_replace\('platform_private\.ai_agent_role_keys\(uuid,uuid,boolean\)',\s*\$old\$([\s\S]*?)\$old\$, \$new\$([\s\S]*?)\$new\$\)/u);
assert.ok(patch, "the B2B migration patches the role rule");
assert.ok(keysFn.includes(patch[1]), "the patched fragment is in the 421 body");

// То, что читает база: ключи и направления кураторов.
const sqlAllKeys = [...keysFn.replace(patch[1], patch[2]).match(/v_all CONSTANT TEXT\[\] := ARRAY\[([^\]]+)\]/u)[1].matchAll(/'([^']+)'/gu)].map((m) => m[1]);
const sqlDirections = Object.fromEntries(
  [...keysFn.matchAll(/\('(curator-[a-z]+)', '([A-Z]+)'\)/gu)].map((m) => [m[1], m[2]]),
);

test("the SQL role rule names the same agents and directions as the app catalog", () => {
  assert.deepEqual(sqlAllKeys, [...AI_AGENT_KEYS]);
  const curators = AI_AGENT_CATALOG.filter((entry) => entry.groupKey === "curators");
  assert.deepEqual(sqlDirections, Object.fromEntries(curators.map((entry) => [entry.key, entry.direction])));
  assert.deepEqual([...AI_AGENTS_CURATOR_KEYS], curators.map((entry) => entry.key), "the case card buttons and the role preview use the same curators");
});

test("every staff reader and the run authorization of agents carry the role check; settings stay admin-only", () => {
  for (const fn of [
    "ai_agents_list_v1", "ai_agents_get_v1", "ai_agents_runs_list_v1", "ai_agents_run_get_v1",
    "ai_agents_drafts_list_v1", "ai_agents_draft_decide_v1", "ai_agents_digests_list_v1", "ai_agents_run_authorize_v1",
  ]) {
    assert.match(sql, new RegExp(`platform\\.${fn}\\(`, "u"), fn);
  }
  assert.doesNotMatch(sql, /platform\.ai_agents_update_v1/u);
  assert.match(sql, /REVOKE ALL ON FUNCTION platform_private\.ai_agent_role_keys\(UUID, UUID, BOOLEAN\),\s*platform_private\.ai_agent_role_require\(UUID, UUID, BOOLEAN, TEXT\)\s*FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;/u);
  assert.match(sql, /^BEGIN;$/mu);
  assert.match(sql, /^COMMIT;\s*$/mu);
  assert.match(sql, /a421_already_applied/u);
  assert.match(sql, /a421_anchor_drift/u);
});
