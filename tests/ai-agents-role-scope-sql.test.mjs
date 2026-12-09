// «ИИ-агенты»: правило «каждая роль — только своих агентов» живёт и в приложении (`agent-access.ts`), и в базе (миграция 421).
// Этот тест — защита от расхождения двух слоёв (правило владельца «Один источник правды»): он читает миграцию и сверяет с
// каталогом агентов и правилами приложения ключи, направления и права, а затем прогоняет ТО ЖЕ правило роли из миграции
// против `aiAgentsAccess` на наборах выдуманных сотрудников. Это не выполнение в Postgres: поведение самих RPC на живой
// базе проверяет граничный набор `supabase/tests/platform_ai_agent_role_scope.sql` (его гоняет test-postgres-authorization.sh).
//
//   node --conditions=react-server --experimental-strip-types --test tests/ai-agents-role-scope-sql.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { AI_AGENT_CATALOG, AI_AGENT_KEYS } from "../src/lib/ai-agents/contract.ts";
import {
  AI_AGENTS_CURATOR_PERMISSIONS,
  AI_AGENTS_SALES_PERMISSION,
  aiAgentsAccess,
} from "../src/lib/server/ai-agents/agent-access.ts";

const sql = readFileSync(new URL("../supabase/migrations/421_platform_ai_agent_role_scope.sql", import.meta.url), "utf8");
const body = (name) => {
  const start = sql.indexOf(`CREATE FUNCTION platform_private.${name}(`);
  assert.ok(start >= 0, name);
  return sql.slice(start, sql.indexOf("\n$$;", start));
};
const keysFn = body("ai_agent_role_keys");

// То, что читает база: ключи, направления куратора, права ролей.
const sqlAllKeys = [...keysFn.match(/v_all CONSTANT TEXT\[\] := ARRAY\[([^\]]+)\]/u)[1].matchAll(/'([^']+)'/gu)].map((m) => m[1]);
const sqlDirections = Object.fromEntries(
  [...keysFn.matchAll(/\('(curator-[a-z]+)', '([A-Z]+)'\)/gu)].map((m) => [m[1], m[2]]),
);
const sqlPermissions = new Set([...keysFn.matchAll(/staff_has_permission\([^,]+, [^,]+, '([^']+)'\)/gu)].map((m) => m[1]));

test("the SQL role rule names the same agents, directions and rights as the app catalog", () => {
  assert.deepEqual(sqlAllKeys, [...AI_AGENT_KEYS]);
  const curators = AI_AGENT_CATALOG.filter((entry) => entry.groupKey === "curators");
  assert.deepEqual(sqlDirections, Object.fromEntries(curators.map((entry) => [entry.key, entry.direction])));
  assert.deepEqual(
    sqlPermissions,
    new Set([AI_AGENTS_SALES_PERMISSION, ...AI_AGENTS_CURATOR_PERMISSIONS]),
  );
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

// Правило роли из миграции, исполненное в JS по тому же тексту: ключи из VALUES, права из staff_has_permission, запасное
// правило «без направления — все кураторы». Если миграция изменит логику, а приложение нет, сравнение ниже упадёт.
function sqlRoleKeys({ isAdmin, permissions, directions }) {
  if (isAdmin) return [...sqlAllKeys];
  let keys = [];
  if ([...sqlPermissions].some((p) => AI_AGENTS_CURATOR_PERMISSIONS.includes(p) && permissions.includes(p))) {
    keys = Object.entries(sqlDirections).filter(([, d]) => directions.length === 0 || directions.includes(d)).map(([k]) => k);
  }
  if (permissions.includes(AI_AGENTS_SALES_PERMISSION)) keys = ["sales", ...keys];
  return keys;
}
const assignment = (kind, key) => ({ id: "x", roleId: "r", label: "L", bundleId: "b", bundleVersion: 1, scope: { kind, key, resourceKind: null } });
const actors = [
  { name: "admin", isAdmin: true, permissions: [], directions: [] },
  { name: "sales", isAdmin: false, permissions: ["ai.agent.use", AI_AGENTS_SALES_PERMISSION], directions: [] },
  { name: "curator without direction", isAdmin: false, permissions: ["ai.agent.use", "case.read.full"], directions: [] },
  { name: "curator MY", isAdmin: false, permissions: ["ai.agent.use", "case.read.full", "profile.read.full"], directions: ["MY"] },
  { name: "curator CN and EUROPE", isAdmin: false, permissions: ["ai.agent.use", "profile.read.full"], directions: ["CN", "EUROPE"] },
  { name: "sales and curator TR", isAdmin: false, permissions: ["ai.agent.use", AI_AGENTS_SALES_PERMISSION, "case.read.full"], directions: ["TR"] },
  { name: "viewer with only ai.agent.use", isAdmin: false, permissions: ["ai.agent.use"], directions: [] },
  { name: "accountant", isAdmin: false, permissions: ["ai.agent.use", "lead.read"], directions: [] },
];

for (const actor of actors) {
  test(`database role rule equals the app rule for: ${actor.name}`, () => {
    const app = aiAgentsAccess({
      systemRole: actor.isAdmin ? "admin" : "staff",
      presentationRole: null,
      permissionKeys: actor.permissions,
      assignments: [assignment("own", null), ...actor.directions.map((d) => assignment("direction", d))],
    });
    assert.deepEqual([...sqlRoleKeys(actor)].sort(), [...app.keys].sort());
  });
}

test("a Malaysia curator does not get China, sales or director agents; the app and the database agree", () => {
  const keys = sqlRoleKeys(actors[3]);
  assert.deepEqual(keys, ["curator-my"]);
});
