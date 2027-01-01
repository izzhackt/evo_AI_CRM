// «Мозг компании» (миграция 381, 28.11.2026): экран «Факты» («База знаний», до 07.12.2026 — «Настройки»), его чтения и действия. Данные синтетические; настоящие
// модули собираются esbuild с подменой только границ (`server-only`, клиент базы, охрана страницы, действия формы).
//
//   node --conditions=react-server --experimental-strip-types --test tests/ai-agents-facts-ui.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

import {
  COMPANY_FACT_LIMITS,
  bishkekToday,
  companyFactDateLabel,
  mapCompanyFactError,
  parseCompanyFactSaved,
  parseCompanyFacts,
} from "../src/lib/ai-agents/company-facts.ts";
import {
  COMPANY_FACT_AUDIENCE_WORD,
  COMPANY_FACT_FORM_MESSAGE,
  COMPANY_FACT_SOURCE_WORD,
  companyFactTopicKeys,
  companyFactTopicTitle,
} from "../src/lib/v3/wording.ts";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const read = (path) => readFileSync(root(path), "utf8");

const ID = (n) => `38000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FACT = (n, over = {}) => ({
  id: ID(n), topic: "course.sat.group", statementRu: "Групповой курс SAT: 10 недель, 299 долларов США.", statementKy: null, statementEn: null,
  audience: "client", source: "agent_instruction", sourceRef: "src/content/ai-agents/sales.md#Курсы", verifiedAt: "2026-10-23",
  supersedesId: null, verifiedByMembershipId: null, verifiedByName: null, status: "active", updatedAt: "2026-11-28T09:00:00Z", ...over,
});
const DATA = (facts, over = {}) => ({
  facts, truncated: false, today: "2026-11-28", counts: { active: facts.filter((f) => f.status === "active").length }, canManage: true, ...over,
});

/* -------------------------------------------------------------------------------- разбор ответа базы */

test("the list answer is parsed strictly: shape, dates, ids, topics, texts and counts", () => {
  const ok = parseCompanyFacts(DATA([FACT(1), FACT(2, { topic: "promise.admission", audience: "internal" })]));
  assert.equal(ok?.facts.length, 2);
  assert.equal(ok?.today, "2026-11-28");
  assert.deepEqual(ok?.counts, { active: 2 });
  const bad = (patch) => assert.equal(parseCompanyFacts({ ...DATA([FACT(1)]), ...patch }), null);
  // Цены: три поля миграции 532; база без них — пустые поля, а не ошибка.
  assert.deepEqual([ok.facts[0].clientPrice, ok.facts[0].internalPrice, ok.facts[0].clientWordingRu], [null, null, null]);
  const priced = parseCompanyFacts(DATA([FACT(1, { clientPrice: "от 1 000 $", internalPrice: "900 $", clientWordingRu: "Стоимость от 1 000 $" })])).facts[0];
  assert.deepEqual([priced.clientPrice, priced.internalPrice, priced.clientWordingRu], ["от 1 000 $", "900 $", "Стоимость от 1 000 $"]);
  assert.equal(parseCompanyFacts(DATA([FACT(1, { internalPrice: 900 })])), null);
  bad({ facts: "no" });
  bad({ truncated: "no" });
  bad({ today: "28.11.2026" });
  bad({ canManage: 1 });
  bad({ counts: { active: -1 } });
  bad({ counts: { expired: 0 } });
  for (const patch of [{ id: "x" }, { topic: "Bad Topic" }, { topic: "single" }, { statementRu: "" }, { statementRu: "я".repeat(COMPANY_FACT_LIMITS.statementMaxChars + 1) },
    { audience: "everyone" }, { source: "web" }, { verifiedAt: "2026-02-30" }, { status: "published" }, { statementKy: "" }]) {
    assert.equal(parseCompanyFacts(DATA([FACT(1, patch)])), null, JSON.stringify(patch));
  }
  assert.deepEqual(parseCompanyFactSaved({ factId: ID(5).toUpperCase(), status: "saved" }), { factId: ID(5), status: "saved" });
  assert.equal(parseCompanyFactSaved({ factId: "x", status: "saved" }), null);
  assert.equal(parseCompanyFactSaved({ factId: ID(5), status: "done" }), null);
});

test("facts have no expiry (migration 396): an answer from before it still parses, and nothing about a date of expiry is kept", () => {
  const old = parseCompanyFacts({
    ...DATA([FACT(1, { validUntil: "2020-01-01", validity: "expired", daysLeft: -2000 }), FACT(2, { topic: "promise.admission", validUntil: null, validity: "unlimited", daysLeft: null })]),
    counts: { active: 2, expired: 1, expiring: 0 },
  });
  assert.equal(old?.facts.length, 2, "the extra keys of the old answer are skipped, not refused");
  assert.deepEqual(old?.counts, { active: 2 });
  for (const fact of old?.facts ?? []) for (const key of ["validUntil", "validity", "daysLeft"]) assert.ok(!(key in fact), `${key} is not kept`);
});

test("database errors become the outcomes the form speaks in", () => {
  const table = [
    [{ code: "42501", message: "ai_agent_forbidden" }, "forbidden"],
    [{ code: "22023", message: "company_fact_verification_required" }, "verification_required"],
    [{ code: "22023", message: "company_fact_invalid_dates" }, "invalid"],
    [{ code: "22023", message: "company_fact_invalid_patch" }, "invalid"],
    [{ code: "23505", message: "company_fact_topic_exists" }, "topic_exists"],
    [{ code: "40001", message: "company_fact_stale" }, "stale"],
    [{ code: "40001", message: "company_fact_request_conflict" }, "request_conflict"],
    [{ code: "P0002", message: "company_fact_not_found" }, "not_found"],
    [{ code: "PGRST202", message: "Could not find the function" }, "not_ready"],
    [{ code: "XX000", message: "boom" }, "unavailable"],
    [null, "unavailable"],
  ];
  for (const [error, expected] of table) assert.equal(mapCompanyFactError(error), expected, JSON.stringify(error));
  // Every outcome has words; none is a raw code.
  for (const key of ["forbidden", "invalid", "verification_required", "topic_exists", "stale", "not_found", "request_conflict", "not_ready", "unavailable", "saved", "unchanged", "retired"]) {
    assert.match(COMPANY_FACT_FORM_MESSAGE[key], /[А-Яа-я]/u, key);
    assert.doesNotMatch(COMPANY_FACT_FORM_MESSAGE[key], /company_fact|ai_agent|_/u, key);
  }
});

test("dates: the Bishkek day is UTC+6 and the label is day.month.year", () => {
  assert.equal(bishkekToday(new Date("2026-11-28T17:59:59Z")), "2026-11-28");
  assert.equal(bishkekToday(new Date("2026-11-28T18:00:00Z")), "2026-11-29", "00:00 in Bishkek is the new day");
  assert.equal(companyFactDateLabel("2026-10-23"), "23.10.2026");
  assert.equal(companyFactDateLabel(null), "");
});

/* ------------------------------------------------------------------------------------------ слова */

test("every topic the migration seeds has its own title; no title or word shows a raw key", () => {
  const sql = read("supabase/migrations/381_platform_company_facts.sql");
  const seed = JSON.parse(/\$seed\$(\[.*?\])\$seed\$/su.exec(sql)[1]);
  const titled = new Set(companyFactTopicKeys());
  for (const row of seed) {
    assert.ok(titled.has(row.topic), `${row.topic} has a title`);
    const title = companyFactTopicTitle(row.topic);
    assert.match(title, /[А-Яа-я]/u, row.topic);
    assert.doesNotMatch(title, /^[a-z0-9_.-]+$/u, `${row.topic}: the title is words, not the key`);
  }
  assert.equal(titled.size, seed.length, "no title without a seeded topic");
  assert.equal(companyFactTopicTitle("course.unknown.thing"), "Курсы", "an unknown topic falls back to its group word");
  assert.equal(companyFactTopicTitle("zzz.unknown"), "Факт", "an unknown group is still words");
  for (const map of [COMPANY_FACT_AUDIENCE_WORD, COMPANY_FACT_SOURCE_WORD]) {
    for (const [key, word] of Object.entries(map)) assert.match(word, /[А-Яа-я]/u, key);
  }
});

/* ---------------------------------------------------------------------------- сборка настоящих модулей */

const SERVER_ONLY = `export {};`;
const ACTION_STUB = `const f = async (previous) => ({ ...previous, status: "idle" }); module.exports = { saveCompanyFactAction: f, retireCompanyFactAction: f };`;
const FAKE_SUPABASE = `exports.createSupabaseServerClient = async () => ({
  schema: (schema) => ({ rpc: async (name, args) => { globalThis.__rpc.calls.push({ schema, name, args }); const next = globalThis.__rpc.next; if (next instanceof Error) throw next; return next; } }),
});`;
const GUARDS = `export async function requirePlatformStaffActor() { return globalThis.__actor; }`;
const CACHE = `export function revalidatePath(path) { (globalThis.__revalidated ??= []).push(path); }`;
const NAV = `export function redirect() { throw new Error("redirect"); } export function notFound() { throw new Error("notfound"); }`;

async function bundle(name, entrySource) {
  const dir = mkdtempSync(join(tmpdir(), `facts-${name}-`));
  try {
    writeFileSync(join(dir, "entry.tsx"), entrySource);
    const outfile = join(dir, "out.cjs");
    await build({
      entryPoints: [join(dir, "entry.tsx")], outfile, bundle: true, platform: "node", format: "cjs", jsx: "automatic",
      tsconfig: root("tsconfig.json"), absWorkingDir: root(""), nodePaths: [root("node_modules")], logLevel: "silent",
      define: { "process.env.NODE_ENV": '"production"' },
      plugins: [{
        name: "facts-test",
        setup(b) {
          b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
          b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: SERVER_ONLY, loader: "js" }));
          b.onResolve({ filter: /supabase\/server(\.ts)?$/ }, () => ({ path: "fake-supabase", namespace: "fake" }));
          b.onLoad({ filter: /.*/, namespace: "fake" }, () => ({ contents: FAKE_SUPABASE, loader: "js" }));
          b.onResolve({ filter: /(^|\/)platform-guards(\.ts)?$/ }, () => ({ path: "guards", namespace: "guards" }));
          b.onLoad({ filter: /.*/, namespace: "guards" }, () => ({ contents: GUARDS, loader: "js" }));
          b.onResolve({ filter: /^next\/cache$/ }, () => ({ path: "cache", namespace: "cache" }));
          b.onLoad({ filter: /.*/, namespace: "cache" }, () => ({ contents: CACHE, loader: "js" }));
          b.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "nav", namespace: "nav" }));
          b.onLoad({ filter: /.*/, namespace: "nav" }, () => ({ contents: NAV, loader: "js" }));
          b.onResolve({ filter: /platform-company-fact-actions$/ }, (args) => (args.importer.endsWith("entry.tsx") ? null : { path: "actions-stub", namespace: "actions" }));
          b.onLoad({ filter: /.*/, namespace: "actions" }, () => ({ contents: ACTION_STUB, loader: "js" }));
          b.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }));
        },
      }],
    });
    return createRequire(root("package.json"))(outfile);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

let sourceModule;
const source = async () => (sourceModule ??= await bundle("source", `export * from ${JSON.stringify(root("src/lib/v3/company-facts-source.ts"))};`));
let actionsModule;
const actions = async () => (actionsModule ??= await bundle("actions", `export * from ${JSON.stringify(root("src/lib/platform-company-fact-actions.ts"))};`));
let viewModule;
const view = async () => (viewModule ??= await bundle("view", `
import { renderToStaticMarkup } from "react-dom/server";
import { CompanyFactsNext } from "@/components/staff/knowledge/facts/CompanyFactsNext";
import { CompanyFactForm, CompanyFactRetire, CompanyFactVerifyButton } from "@/components/staff/knowledge/facts/CompanyFactForm";
export const html = {
  list: (props) => renderToStaticMarkup(<CompanyFactsNext {...props} />),
  form: (fact) => renderToStaticMarkup(<CompanyFactForm fact={fact} />),
  verify: (fact) => renderToStaticMarkup(<CompanyFactVerifyButton fact={fact} />),
  retire: (fact) => renderToStaticMarkup(<CompanyFactRetire fact={fact} />),
};`));

const ACTOR = { organizationId: ID(1), systemRole: "admin", presentationRole: null, displayName: "Админ Синтетический", permissionKeys: [] };
const strip = (markup) => markup.replace(/<!-- -->/gu, "");

/* --------------------------------------------------------------------------------- чтения и запись */

test("the read calls the list function with every status and parses the answer; refusals are words, not crashes", async () => {
  const { readCompanyFacts } = await source();
  globalThis.__rpc = { calls: [], next: { data: DATA([FACT(1)]), error: null } };
  const ok = await readCompanyFacts(ACTOR);
  assert.equal(ok.status, "available");
  assert.deepEqual(globalThis.__rpc.calls[0], {
    schema: "platform", name: "ai_company_facts_list_v1",
    args: { p_organization_id: ID(1), p_topic_prefix: null, p_status: "all", p_audience: null, p_limit: 500 },
  });
  for (const [error, expected] of [[{ code: "42501", message: "ai_agent_forbidden" }, "denied"], [{ code: "PGRST202", message: "x" }, "not_ready"], [{ code: "XX000", message: "x" }, "unavailable"]]) {
    globalThis.__rpc = { calls: [], next: { data: null, error } };
    assert.equal((await readCompanyFacts(ACTOR)).status, expected);
  }
  globalThis.__rpc = { calls: [], next: { data: { facts: "broken" }, error: null } };
  assert.equal((await readCompanyFacts(ACTOR)).status, "unavailable", "a broken shape is unavailable");
  globalThis.__rpc = { calls: [], next: new Error("network") };
  assert.equal((await readCompanyFacts(ACTOR)).status, "unavailable", "a thrown call is unavailable");
});

test("save and retire pass the patch and the request id to the database and map every answer", async () => {
  const { saveCompanyFact, retireCompanyFact } = await source();
  globalThis.__rpc = { calls: [], next: { data: { factId: ID(9), status: "saved", changed: ["verified"] }, error: null } };
  assert.deepEqual(await saveCompanyFact(ACTOR, { factId: ID(3), patch: { markVerified: true }, requestId: ID(100) }), { status: "saved" });
  assert.deepEqual(globalThis.__rpc.calls[0], {
    schema: "platform", name: "ai_company_facts_save_v1", args: { p_organization_id: ID(1), p_fact_id: ID(3), p_patch: { markVerified: true }, p_request_id: ID(100) },
  });
  globalThis.__rpc = { calls: [], next: { data: { factId: ID(3), status: "unchanged", changed: [] }, error: null } };
  assert.deepEqual(await saveCompanyFact(ACTOR, { factId: null, patch: { a: 1 }, requestId: ID(101) }), { status: "unchanged" });
  globalThis.__rpc = { calls: [], next: { data: null, error: { code: "40001", message: "company_fact_stale" } } };
  assert.deepEqual(await saveCompanyFact(ACTOR, { factId: ID(3), patch: { markVerified: true }, requestId: ID(102) }), { status: "stale" });
  globalThis.__rpc = { calls: [], next: { data: { factId: ID(3), status: "retired" }, error: null } };
  assert.deepEqual(await retireCompanyFact(ACTOR, ID(3), ID(103)), { status: "retired" });
  assert.equal(globalThis.__rpc.calls[0].name, "ai_company_facts_retire_v1");
  globalThis.__rpc = { calls: [], next: { data: { factId: ID(3), status: "saved" }, error: null } };
  assert.deepEqual(await retireCompanyFact(ACTOR, ID(3), ID(104)), { status: "unavailable" }, "a retire answer that is not «retired» is not success");
  globalThis.__rpc = { calls: [], next: new Error("down") };
  assert.deepEqual(await saveCompanyFact(ACTOR, { factId: null, patch: {}, requestId: ID(105) }), { status: "unavailable" });
});

/* --------------------------------------------------------------------------------- серверные действия */

function form(fields) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}
const SAVE_FIELDS = (over = {}) => ({
  request_id: ID(200), fact_id: ID(3), topic: "", audience: "", statement_ru: "Новый текст", statement_ky: "", statement_en: "",
  client_price: "от 1 000 $", internal_price: "", client_wording_ru: "", source: "owner",
  source_ref: "", mark_verified: "1", ...over,
});
const PREVIOUS = { status: "idle", requestId: ID(199) };

test("the save action: preview and malformed forms are refused before the database; the patch is built from the form", async () => {
  const { saveCompanyFactAction } = await actions();
  globalThis.__actor = ACTOR;
  globalThis.__rpc = { calls: [], next: { data: { factId: ID(9), status: "saved", changed: ["statementRu"] }, error: null } };
  globalThis.__revalidated = [];
  const saved = await saveCompanyFactAction(PREVIOUS, form(SAVE_FIELDS()));
  assert.deepEqual(saved, { status: "saved", requestId: ID(200) });
  assert.deepEqual(globalThis.__rpc.calls[0].args, {
    p_organization_id: ID(1), p_fact_id: ID(3), p_request_id: ID(200),
    p_patch: { statementRu: "Новый текст", statementKy: null, statementEn: null, clientPrice: "от 1 000 $", internalPrice: null, clientWordingRu: null, source: "owner", sourceRef: null, markVerified: true },
  });
  assert.deepEqual(globalThis.__revalidated, ["/knowledge"], "the «Факты» tab of «База знаний» reads again");

  // A new fact carries its topic and audience; an edit never does.
  globalThis.__rpc.calls = [];
  await saveCompanyFactAction(PREVIOUS, form(SAVE_FIELDS({ fact_id: "", topic: "promise.test", audience: "internal" })));
  assert.deepEqual(globalThis.__rpc.calls[0].args.p_patch, {
    statementRu: "Новый текст", statementKy: null, statementEn: null, clientPrice: "от 1 000 $", internalPrice: null, clientWordingRu: null, source: "owner", sourceRef: null, markVerified: true, topic: "promise.test", audience: "internal",
  });
  assert.equal(globalThis.__rpc.calls[0].args.p_fact_id, null);

  globalThis.__rpc.calls = [];
  const refused = [
    [{ ...ACTOR, presentationRole: "sales" }, SAVE_FIELDS(), "forbidden"],
    [ACTOR, SAVE_FIELDS({ request_id: "x" }), "invalid"],
    [ACTOR, SAVE_FIELDS({ statement_ru: "   " }), "invalid"],
    [ACTOR, SAVE_FIELDS({ statement_ru: "я".repeat(1501) }), "invalid"],
    [ACTOR, SAVE_FIELDS({ client_price: "9".repeat(201) }), "invalid"],
    [ACTOR, SAVE_FIELDS({ client_wording_ru: "я".repeat(501) }), "invalid"],
    [ACTOR, SAVE_FIELDS({ source: "web" }), "invalid"],
    [ACTOR, SAVE_FIELDS({ valid_until: "2027-01-31" }), "invalid"],
    [ACTOR, SAVE_FIELDS({ fact_id: "not-an-id" }), "invalid"],
    [ACTOR, SAVE_FIELDS({ fact_id: "", topic: "Bad Topic", audience: "client" }), "invalid"],
    [ACTOR, SAVE_FIELDS({ fact_id: "", topic: "promise.test", audience: "everyone" }), "invalid"],
    [ACTOR, SAVE_FIELDS({ statement_ru: "a\u0000b" }), "invalid"],
  ];
  for (const [actor, fields, expected] of refused) {
    globalThis.__actor = actor;
    assert.equal((await saveCompanyFactAction(PREVIOUS, form(fields))).status, expected, JSON.stringify(fields).slice(0, 80));
  }
  globalThis.__actor = ACTOR;
  const extra = form(SAVE_FIELDS()); extra.set("surprise", "1");
  assert.equal((await saveCompanyFactAction(PREVIOUS, extra)).status, "invalid", "an unknown field fails closed");
  assert.equal(globalThis.__rpc.calls.length, 0, "none of the refusals reached the database");

  // A refusal from the database keeps the request id (a retry repeats it).
  globalThis.__rpc = { calls: [], next: { data: null, error: { code: "22023", message: "company_fact_verification_required" } } };
  assert.deepEqual(await saveCompanyFactAction(PREVIOUS, form(SAVE_FIELDS({ mark_verified: "0" }))), { status: "verification_required", requestId: ID(200) });
});

/** То, что браузер отправит с отрисованной формы: каждый элемент с `name` и его начальное значение (для этих форм без HTML-сущностей). */
function submitted(markup) {
  const data = new FormData();
  for (const [, tag, attrs, body = ""] of markup.matchAll(/<(input|textarea|select)\b([^>]*)>(?:([\s\S]*?)<\/\1>)?/gu)) {
    const attr = (source, name) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`, "u").exec(source)?.[1];
    const name = attr(attrs, "name");
    if (!name) continue;
    const chosen = /<option\b([^>]*\sselected=""[^>]*)>/u.exec(body)?.[1] ?? /<option\b([^>]*)>/u.exec(body)?.[1] ?? "";
    data.append(name, tag === "input" ? attr(attrs, "value") ?? "" : tag === "textarea" ? body.replace(/^\n/u, "") : attr(chosen, "value") ?? "");
  }
  return data;
}

test("«Изменить», «Проверено» и «Добавить факт»: сервер принимает ровно те поля, которые отправляет отрисованная форма", async () => {
  const { saveCompanyFactAction } = await actions();
  const { html } = await view();
  const fact = FACT(3);
  const patch = { statementRu: fact.statementRu, statementKy: null, statementEn: null, clientPrice: null, internalPrice: null, clientWordingRu: null, source: fact.source, sourceRef: fact.sourceRef };
  globalThis.__actor = ACTOR;
  const send = async (data) => {
    globalThis.__rpc = { calls: [], next: { data: { factId: ID(9), status: "saved", changed: ["statementRu"] }, error: null } };
    const { status } = await saveCompanyFactAction(PREVIOUS, data);
    return { status, args: globalThis.__rpc.calls[0]?.args };
  };

  const edit = submitted(html.form(fact));
  edit.set("statement_ru", "Исправленный текст");
  edit.set("mark_verified", "1");
  const edited = await send(edit);
  assert.equal(edited.status, "saved", "правка действующего факта сохраняется");
  assert.equal(edited.args.p_fact_id, fact.id);
  assert.deepEqual(edited.args.p_patch, { ...patch, statementRu: "Исправленный текст", markVerified: true }, "тему и аудиторию правка не меняет");

  const verified = await send(submitted(html.verify(fact)));
  assert.equal(verified.status, "saved");
  assert.deepEqual(verified.args.p_patch, { ...patch, markVerified: true });

  const create = submitted(html.form(null));
  create.set("topic", "promise.test");
  create.set("statement_ru", "Новый факт");
  const created = await send(create);
  assert.equal(created.status, "saved");
  assert.equal(created.args.p_fact_id, null);
  assert.equal(created.args.p_patch.topic, "promise.test");
  assert.equal(created.args.p_patch.audience, "client");
});

test("the retire action is refused in preview, needs both ids and reports the database outcome", async () => {
  const { retireCompanyFactAction } = await actions();
  globalThis.__actor = { ...ACTOR, presentationRole: "sales" };
  globalThis.__rpc = { calls: [], next: { data: { factId: ID(3), status: "retired" }, error: null } };
  assert.equal((await retireCompanyFactAction(PREVIOUS, form({ request_id: ID(300), fact_id: ID(3) }))).status, "forbidden");
  globalThis.__actor = ACTOR;
  assert.equal((await retireCompanyFactAction(PREVIOUS, form({ request_id: ID(300), fact_id: "x" }))).status, "invalid");
  assert.equal(globalThis.__rpc.calls.length, 0);
  assert.deepEqual(await retireCompanyFactAction(PREVIOUS, form({ request_id: ID(300), fact_id: ID(3) })), { status: "retired", requestId: ID(300) });
  globalThis.__rpc = { calls: [], next: { data: null, error: { code: "40001", message: "company_fact_stale" } } };
  assert.equal((await retireCompanyFactAction(PREVIOUS, form({ request_id: ID(301), fact_id: ID(3) }))).status, "stale");
});

/* ---------------------------------------------------------------------------------------- экран */

const LIST = [
  FACT(1),
  FACT(2, { topic: "calendar.cn.intake_2027.2026_11", audience: "client", verifiedAt: "2025-01-10", statementRu: "Ноябрь 2026: регистрация на HSK и CSCA." }),
  FACT(3, { topic: "docs.cn.bank_statement", statementKy: "Банк тастыктамасы", statementEn: "Bank statement" }),
  FACT(4, { topic: "promise.admission", audience: "internal", verifiedByName: "Ольга Синтетическая" }),
  FACT(5, { topic: "course.ielts.group", status: "retired" }),
];
const COUNTS = { active: 4 };
const AVAILABLE = (over = {}) => ({ status: "available", data: DATA(LIST, { counts: COUNTS, ...over }) });

test("the table shows the topic in words with the key small, the text, the audience, the source and who checked it when", async () => {
  const { html } = await view();
  const markup = strip(html.list({ read: AVAILABLE(), readOnly: false }));
  assert.match(markup, /Курс SAT: группа и цена/u);
  assert.match(markup, /course\.sat\.group/u, "the key is there, small");
  assert.match(markup, /Групповой курс SAT: 10 недель, 299 долларов США\./u);
  assert.match(markup, /KY: Банк тастыктамасы/u);
  assert.match(markup, /EN: Bank statement/u);
  assert.match(markup, /Клиентский/u);
  assert.match(markup, /Внутренний/u);
  assert.match(markup, /Инструкция агента/u);
  assert.match(markup, /23\.10\.2026/u);
  assert.match(markup, /10\.01\.2025/u, "a fact checked long ago is shown as it is, with its date");
  assert.match(markup, /Ольга Синтетическая/u);
  assert.match(markup, /Перенесён из инструкции/u);
  // No expiry anywhere (owner decision 04.12.2026): no column, filter, banner or mark.
  const shown = markup.replace(/<[^>]*>/gu, " ");
  assert.doesNotMatch(shown, /Годен до|Просрочен|Скоро истек|Без срока|Осталось \d+ дн|Последний день/u);
  assert.doesNotMatch(markup, /v3-company-facts-expired|v3-company-facts-expiring|aria-pressed/u);
  // No raw code reaches the screen.
  const visibleText = markup.replace(/<[^>]*>/gu, " ");
  for (const raw of ["agent_instruction", "kb_node", "catalog_cost", "client", "internal", "supersedes", "valid_until"]) {
    assert.ok(!visibleText.includes(raw), `${raw} is not on screen`);
  }
});

test("retired facts are hidden until asked; the actions exist only for active facts and only with the right", async () => {
  const { html } = await view();
  const markup = strip(html.list({ read: AVAILABLE(), readOnly: false }));
  assert.doesNotMatch(markup, /Курс IELTS: группа и цена/u, "the retired fact is not in the list by default");
  assert.match(markup, /Показать снятые · 1/u);
  assert.match(markup, /Добавить факт/u);
  assert.equal([...markup.matchAll(/data-testid="v3-company-fact-verify"/gu)].length, 4 * 2, "a «Проверено» button per active fact (table and phone card)");
  assert.match(markup, /aria-label="Изменить: Курс SAT: группа и цена"/u);
  // Read only: a viewer or a role preview sees the facts and no buttons, and is told why.
  for (const props of [{ read: AVAILABLE({ canManage: false }), readOnly: false }, { read: AVAILABLE(), readOnly: true }]) {
    const quiet = strip(html.list(props));
    assert.match(quiet, /Курс SAT: группа и цена/u);
    assert.doesNotMatch(quiet, /Добавить факт|v3-company-fact-verify|Изменить:/u);
  }
  assert.match(strip(html.list({ read: AVAILABLE({ canManage: false }), readOnly: false })), /Правка фактов доступна тем, у кого есть право управлять ИИ-агентами/u);
});

test("an empty list says what to do; broken reads are one sentence", async () => {
  const { html } = await view();
  const empty = strip(html.list({ read: { status: "available", data: DATA([]) }, readOnly: false }));
  assert.match(empty, /Фактов пока нет\. Добавьте первый/u);
  assert.match(strip(html.list({ read: { status: "denied" }, readOnly: false })), /Факты компании видят сотрудники с доступом к ИИ-агентам\./u);
  assert.match(strip(html.list({ read: { status: "not_ready" }, readOnly: false })), /Раздел готовится\./u);
  const down = strip(html.list({ read: { status: "unavailable" }, readOnly: false }));
  assert.match(down, /Не удалось прочитать факты\./u);
  assert.match(down, /href="\/knowledge\?section=facts"/u);
  const cut = strip(html.list({ read: { status: "available", data: DATA([FACT(1)], { truncated: true }) }, readOnly: false }));
  assert.match(cut, /Показана часть фактов\./u);
});

test("the forms: a new fact asks for topic and audience; an edit keeps them fixed; text edits come with «Проверено»", async () => {
  const { html } = await view();
  const created = strip(html.form(null));
  assert.match(created, /data-testid="v3-company-fact-form-new"/u);
  assert.match(created, /name="topic"/u);
  assert.match(created, /name="audience"/u);
  assert.match(created, /name="fact_id" value=""/u);
  assert.match(created, /name="mark_verified" value="1"/u, "a new fact is verified by the one who adds it");
  assert.match(created, /Подтверждаю: факт проверен сегодня/u);
  const edit = strip(html.form(FACT(1, { statementKy: "Кыргызча", sourceRef: "ref" })));
  assert.match(edit, /data-testid="v3-company-fact-form"/u);
  for (const name of ["topic", "audience"]) {
    const controls = edit.match(new RegExp(`<[^>]*\\bname="${name}"[^>]*>`, "gu"));
    assert.deepEqual(controls, [`<input type="hidden" name="${name}" value=""/>`], `${name} of an existing fact is not editable`);
  }
  assert.match(edit, /Курс SAT: группа и цена/u);
  assert.match(edit, new RegExp(`name="fact_id" value="${ID(1)}"`, "u"));
  assert.match(edit, /name="mark_verified" value="0"/u, "an edit starts unverified; the box is ticked when the text changes");
  assert.match(edit, /Проверено сегодня: текст актуален/u);
  assert.match(edit, /maxLength="1500"|maxlength="1500"/iu);
  assert.match(edit, /Кыргызча/u);
  assert.doesNotMatch(edit + created, /name="valid_until"|Годен до/u, "the form has no expiry field");
  // The one-click «Проверено» sends the same text and marks it verified today.
  const verify = strip(html.verify(FACT(3, { statementKy: "Банк" })));
  assert.match(verify, /name="fact_id" value="[^"]+"/u);
  assert.match(verify, /name="statement_ru" value="Групповой курс SAT/u);
  assert.doesNotMatch(verify, /name="valid_until"/u);
  assert.match(verify, /name="mark_verified" value="1"/u);
  assert.match(verify, /aria-label="Проверено: /u);
  const retire = strip(html.retire(FACT(1)));
  assert.match(retire, /Снятый факт агенты больше не видят/u);
  assert.match(retire, />Снять</u);
  assert.doesNotMatch(retire, /Да, снять факт/u, "retiring needs a second, explicit click");
});

/* ------------------------------------------------------------------------------------- проводка */

// Где экран живёт (вкладка «Базы знаний», прежний адрес «Настроек», кто его открывает и когда он читается) проверяет настоящая страница:
// tests/ui-next-tools.test.mjs («Факты»).
test("the facts screen has no new vocabulary and talks to the database only through the staff client", () => {
  // Words live in wording.ts: no Cyrillic label table in the components or the source.
  for (const file of ["src/components/staff/knowledge/facts/CompanyFactsNext.tsx", "src/lib/v3/company-facts-source.ts", "src/lib/ai-agents/company-facts.ts"]) {
    assert.doesNotMatch(read(file), /(client|internal|owner|agent_instruction): ?"[А-Яа-я]/u, `${file} holds no private label table`);
  }
  // The actions are server actions and call only the source; the source calls only the three database functions.
  assert.match(read("src/lib/platform-company-fact-actions.ts"), /^"use server";/u);
  const src = read("src/lib/v3/company-facts-source.ts");
  assert.deepEqual([...new Set([...src.matchAll(/COMPANY_FACT_RPC\.([a-z]+)/gu)].map((match) => match[1]))].sort(), ["list", "retire", "save"]);
  assert.doesNotMatch(src + read("src/lib/platform-company-fact-actions.ts"), /service_role|createSupabaseServiceClient|sk-ant-/u, "staff client only, no service client");
});

test("no label of the facts screen is written in the components: all of them come from wording.ts", () => {
  for (const file of ["src/components/staff/knowledge/facts/CompanyFactsNext.tsx", "src/components/staff/knowledge/facts/company-fact-columns.tsx", "src/components/staff/knowledge/facts/CompanyFactForm.tsx"]) {
    const code = read(file).replace(/\/\*[\s\S]*?\*\//gu, "").replace(/^\s*\/\/.*$/gmu, "");
    const lines = code.split("\n").filter((line) => /[А-Яа-я]/u.test(line));
    assert.deepEqual(lines, [], `${file} has Russian text outside wording.ts`);
  }
  assert.ok(COMPANY_FACT_FORM_MESSAGE.invalid.includes(String(COMPANY_FACT_LIMITS.statementMaxChars)), "the limit comes from the constant");
  assert.match(COMPANY_FACT_FORM_MESSAGE.invalid, /«Проверено»/u);
});
