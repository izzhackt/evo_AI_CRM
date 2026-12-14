// Чтение заходов на портал (миграция 410, `platform.portal_usage_report_v1`) — его берёт карточка «Заходили на портал» и строка
// «Регистрации студентов ждут решения» вкладки «Главное». Своей вкладки «Порталы и приложение» нет с 15.12.2026 (слово владельца).
// Проверяется поведение: ответ базы разбирается терпимо, но строго; функцию спрашивает только настоящий Admin, отказ — «denied».
// Все данные синтетические: репозиторий публичный.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import ts from "typescript";

import { parsePortalUsage } from "../src/lib/portal-usage-contract.ts";

const require = createRequire(import.meta.url);
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/** Мини-загрузчик TS/TSX: границы сервера подменяются явно (`overrides` — по тексту импорта). */
function loader(overrides = {}) {
  const cache = new Map();
  function load(path) {
    if (cache.has(path)) return cache.get(path).exports;
    const code = ts.transpileModule(read(path), { fileName: path, compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    } }).outputText;
    const compiled = { exports: {} };
    cache.set(path, compiled);
    const resolveFile = (base) => [`${base}.ts`, `${base}.tsx`, base, `${base}/index.ts`, `${base}/index.tsx`].find((file) => existsSync(new URL(`../${file}`, import.meta.url)) && /\.tsx?$/.test(file));
    new Function("require", "module", "exports", code)((id) => {
      if (id in overrides) return overrides[id];
      if (id === "server-only") return {};
      if (id.endsWith(".json") && id.startsWith("@/")) return JSON.parse(read(join("src", id.slice(2))));
      if (id.endsWith(".json") && id.startsWith(".")) return JSON.parse(read(join(dirname(path), id)));
      if (id.startsWith("@/")) return load(resolveFile(join("src", id.slice(2))) ?? assert.fail(id));
      if (id.startsWith(".")) return load(resolveFile(join(dirname(path), id)) ?? assert.fail(`${path}: ${id}`));
      return require(id);
    }, compiled, compiled.exports);
    return compiled.exports;
  }
  return load;
}

const ORG = "10000000-0000-4000-8000-000000000410";
const base = { organizationId: ORG, presentationRole: null, platformAccessVersion: 1, assignments: [] };
const admin = { ...base, systemRole: "admin", permissionKeys: [] };
const preview = { ...admin, presentationRole: "sales" };
const accountant = { ...base, systemRole: "staff", permissionKeys: ["finance.read.full"] };
const salesperson = { ...base, systemRole: "staff", permissionKeys: ["lead.read", "sales.register.read", "sales.report.read"] };

const answer = (over = {}) => ({
  schema_version: 1, organization_id: ORG,
  cases: { total: 120, open: 80, closed: 25, none: 15, never_signed_in: 30, signed_in_7d: 21, signed_in_30d: 44 },
  registrations: { pending: 3, submitted_30d: 17 },
  terms_accepted_in: { web: 40, ios: 12, android: 5 }, ...over,
});

test("the answer is read tolerantly but checked: unknown extra keys are skipped, missing or bad figures, another organization or sums that do not add up are refused", () => {
  const parsed = parsePortalUsage(answer(), ORG);
  // A new column of the database must not break the shipped screen (owner rule 04.12.2026: tolerant read).
  assert.equal(parsePortalUsage(answer({ extra: 1, cases: { ...answer().cases, later: 2 } }), ORG).cases.open, 80);
  assert.equal(parsed.cases.open, 80);
  assert.equal(parsed.termsAcceptedIn.android, 5);
  const cases = (over) => ({ ...answer().cases, ...over });
  for (const bad of [answer({ organization_id: "10000000-0000-4000-8000-0000000000ff" }), answer({ schema_version: 2 }), answer({ cases: (({ open, ...rest }) => rest)(answer().cases) }),
    answer({ cases: cases({ open: 79 }) }), answer({ cases: cases({ signed_in_7d: 45 }) }), answer({ cases: cases({ never_signed_in: 50 }) }),
    answer({ cases: cases({ total: -1 }) }), answer({ cases: cases({ open: "80" }) }), answer({ registrations: { pending: 3 } }),
    answer({ terms_accepted_in: { web: 1, ios: 1 } }), null, [], "x"]) {
    assert.throws(() => parsePortalUsage(bad, ORG));
  }
});

function usageSource(handler, actor) {
  const rpcs = [];
  const client = { schema: (name) => ({ rpc: async (fn, args) => { rpcs.push([name, fn, args]); return handler(fn, args); } }) };
  const loaded = loader({ "../supabase/server.ts": { createSupabaseServerClient: async () => client } })("src/lib/v3/portal-usage-source.ts");
  return { read: () => loaded.readPortalUsage(actor), rpcs };
}

test("the read asks only the database function, never reaches it for a non-Admin or a role preview, and maps a refusal to «denied»", async () => {
  const allowed = usageSource(() => ({ data: answer(), error: null }), admin);
  const result = await allowed.read();
  assert.equal(result.status, "available");
  assert.equal(result.usage.registrations.pending, 3);
  assert.deepEqual(allowed.rpcs, [["platform", "portal_usage_report_v1", { p_organization_id: ORG }]]);
  for (const actor of [accountant, salesperson, preview]) {
    const refused = usageSource(() => assert.fail("no RPC"), actor);
    assert.deepEqual(await refused.read(), { status: "denied" });
    assert.equal(refused.rpcs.length, 0);
  }
  assert.deepEqual(await usageSource(() => ({ data: null, error: { code: "42501" } }), admin).read(), { status: "denied" });
  assert.deepEqual(await usageSource(() => ({ data: null, error: { code: "XX000" } }), admin).read(), { status: "unavailable" });
  assert.deepEqual(await usageSource(() => ({ data: { wrong: true }, error: null }), admin).read(), { status: "unavailable" });
});
