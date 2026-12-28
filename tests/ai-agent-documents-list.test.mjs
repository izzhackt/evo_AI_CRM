// Список материалов агента читается целиком, порциями: старый материал должен находиться и удаляться так же, как новый.
// Данные выдуманы; подменена только граница — клиент базы.
//
//   node --conditions=react-server --experimental-strip-types --test tests/ai-agent-documents-list.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const ID = (n) => `48000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ACTOR = { organizationId: ID(0), systemRole: "admin", presentationRole: null, permissionKeys: [] };

const FAKE_SUPABASE = `export const createSupabaseServerClient = async () => ({
  schema: () => ({ rpc: async (name, args) => globalThis.__documentsRpc(name, args) }),
});`;

const dir = mkdtempSync(join(tmpdir(), "ai-documents-"));
const outfile = join(dir, "source.cjs");
await build({
  entryPoints: [root("src/lib/v3/ai-agent-source.ts")], outfile, bundle: true, platform: "node", format: "cjs",
  tsconfig: root("tsconfig.json"), absWorkingDir: root(""), logLevel: "silent",
  plugins: [{
    name: "boundary",
    setup(b) {
      b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "fake" }));
      b.onResolve({ filter: /supabase\/server(\.ts)?$/ }, () => ({ path: "supabase", namespace: "fake" }));
      b.onLoad({ filter: /.*/, namespace: "fake" }, (args) => ({ contents: args.path === "supabase" ? FAKE_SUPABASE : "", loader: "js" }));
    },
  }],
});
const { readAiDocuments } = createRequire(import.meta.url)(outfile);
rmSync(dir, { recursive: true, force: true });

/** Материал №1 — самый новый. Время с микросекундами, как отдаёт база. */
const DOCUMENT = (n) => ({
  id: ID(n), title: `Материал ${n}`, kind: "md", audience: "client", status: "ready", stage: null, progress: 100, errorCode: null, source: "seed_kb",
  sourceRef: {}, editedInLab: false, rowVersion: 1, docVersion: 1, replacesId: null, pageCount: null, chunkCount: 1, openReviewCount: 0,
  updatedAt: `2026-10-09T02:40:03.${String(900000 - n).padStart(6, "0")}+00:00`,
});

/** База из `total` материалов с тем же правилом порции и курсора, что у `ai_agent_documents_v1`. */
function database(total, calls) {
  const all = Array.from({ length: total }, (_, index) => DOCUMENT(index + 1));
  return async (name, { p_query: query }) => {
    assert.equal(name, "ai_agent_documents_v1");
    calls.push(query);
    const start = query.beforeId ? all.findIndex((item) => item.id === query.beforeId && item.updatedAt === query.beforeUpdatedAt) + 1 : 0;
    const limit = Math.min(200, query.limit);
    return { data: { items: all.slice(start, start + limit), hasMore: start + limit < total, canManage: true, isAdmin: true }, error: null };
  };
}

test("материалов больше одной порции: список полный, самый старый на месте, повторов нет", async () => {
  const calls = [];
  globalThis.__documentsRpc = database(262, calls);
  const read = await readAiDocuments(ACTOR);
  assert.equal(read.status, "available");
  assert.equal(read.data.items.length, 262);
  assert.equal(new Set(read.data.items.map((item) => item.id)).size, 262);
  assert.equal(read.data.items.at(-1).title, "Материал 262");
  assert.equal(read.data.hasMore, false);
  assert.equal(read.data.canManage, true);
  assert.equal(calls.length, 2);
});

test("одна порция — одно чтение; пустой список остаётся пустым", async () => {
  for (const total of [0, 5, 200]) {
    const calls = [];
    globalThis.__documentsRpc = database(total, calls);
    const read = await readAiDocuments(ACTOR);
    assert.equal(read.data.items.length, total);
    assert.equal(calls.length, 1);
  }
});

test("материал, попавший в обе порции, показан один раз", async () => {
  const pages = [{ items: [DOCUMENT(1), DOCUMENT(2)], hasMore: true }, { items: [DOCUMENT(2), DOCUMENT(3)], hasMore: false }];
  globalThis.__documentsRpc = async () => ({ data: { ...pages.shift(), canManage: true, isAdmin: true }, error: null });
  const read = await readAiDocuments(ACTOR);
  assert.deepEqual(read.data.items.map((item) => item.title), ["Материал 1", "Материал 2", "Материал 3"]);
});

test("вторая порция не прочиталась — это сбой, а не короткий список; отказ базы остаётся отказом", async () => {
  for (const [code, status] of [["XX000", "unavailable"], ["42501", "denied"]]) {
    const first = database(262, []);
    let reads = 0;
    globalThis.__documentsRpc = async (name, args) => ((reads += 1) === 1 ? first(name, args) : { data: null, error: { code } });
    assert.deepEqual(await readAiDocuments(ACTOR), { status });
  }
});

test("бесконечного чтения нет: на пределе список честно помечен неполным", async () => {
  const calls = [];
  globalThis.__documentsRpc = database(5000, calls);
  const read = await readAiDocuments(ACTOR);
  assert.equal(read.data.items.length, 2000);
  assert.equal(read.data.hasMore, true);
  assert.equal(calls.length, 10);
});
