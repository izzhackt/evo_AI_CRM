import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { isConnectedStudentPortalApi, isPublicStudentRegistrationApi } from "../src/lib/platform-route-contract.ts";
import { EVI_LIMITS } from "../src/lib/portal/evi.ts";
import { runEviTurn } from "../src/lib/portal/evi-core.ts";
import { parseProfessionCard } from "../src/lib/portal/professions.ts";
import { readEviApiKey } from "../src/lib/server/evi/messages.ts";
import { resetEviUniversityCatalog } from "../src/lib/server/evi/universities.ts";
import { createStudentPortalMobileEviHandler, createStudentPortalMobileEviStatusHandler } from "../src/lib/server/student-portal-mobile-evi-route-handler.ts";
import { MY_ID, fakeCatalogClient } from "./fixtures/evi-catalog.mjs";

// «Подбор с Эви» в приложении: границы маршрута и общее ядро. Все данные выдуманы; Supabase и модель не вызываются:
// клиент базы — заглушка с записью вызовов, сеть модели — подмена `fetch` на границе провайдера (api.anthropic.com).

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const TOKEN = ["synthetichead", "syntheticbody", "syntheticpart"].join(".");
const STUDENT = {
  authUserId: "3f6a1e9c-2b3d-4c5e-8f90-123456789abc",
  accessTier: "assisted",
  organizationId: "99999999-9999-4999-8999-999999999999",
  membershipId: "88888888-8888-4888-8888-888888888888",
};
const KEY = "sk-ant-synthetic-key-0000000000000003";
const ENV = { EVO_EVI_ANTHROPIC_API_KEY: KEY };

// Те же опубликованные карточки, что в проверке промта (миграция 359); id карточки — по порядку.
const BODIES = [...read("supabase/migrations/359_platform_profession_cards_v1_1.sql").matchAll(/'(\{"id":.*?\})'/gu)]
  .map((match) => JSON.parse(match[1].replaceAll("''", "'")));
const cardId = (index) => `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
const CARD_ROWS = BODIES.map((body, index) => ({ cardId: cardId(index), cardKey: body.id, version: "1.1.0", body }));

const GRANTED = { status: "granted", policyVersion: "2026-10-25", decidedAt: "2026-11-01T10:00:00Z", currentPolicyVersion: "2026-10-25" };
const DECLINED = { ...GRANTED, status: "declined" };
const OLD_POLICY = { ...GRANTED, policyVersion: "2026-01-01" };

/** Ответ базы на бронь ответа (`platform.reserve_evi_answer_v1`); сами лимиты проверяет SQL-набор. */
const RESERVED = () => ({ data: { reserved: true }, error: null });

/** Клиент сервера (service_role): только бронь. `log` — общий порядок вызовов, `calls` — что именно просили. */
function fakeServer(log, reserve = RESERVED) {
  const calls = [];
  return {
    calls,
    schema: () => ({
      async rpc(name, args) {
        calls.push([name, args]);
        log.push(name);
        return reserve();
      },
    }),
  };
}

function fakeClient(consent = GRANTED) {
  const calls = [];
  return {
    calls,
    schema() {
      return {
        async rpc(name) {
          calls.push(name);
          if (name === "portal_ai_consent_get_v1") return { data: consent, error: null };
          return { data: null, error: { code: "XX000" } };
        },
      };
    },
  };
}

// Чтение каталога и теста интересов идёт тем же клиентом ученика: читатель-заглушка записывает, какой клиент ему дали.
function readers(client) {
  return {
    async readCatalog(given) {
      client.calls.push(given === client ? "catalog:own-client" : "catalog:OTHER-CLIENT");
      return CARD_ROWS.map((row) => parseProfessionCard(row));
    },
    async readOrvis(given) {
      client.calls.push(given === client ? "orvis:own-client" : "orvis:OTHER-CLIENT");
      return null;
    },
  };
}

function providerFetch(replyText, log = []) {
  return async (url, init) => {
    log.push({ url, init });
    return new Response(JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text: replyText }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
}

const HISTORY = [{ role: "assistant", content: "Привет! Начнём?" }, { role: "user", content: "Начнём!" }];

function harness({ actor = STUDENT, consent = GRANTED, reserve, env = ENV, replyText = '{"message":"Что тебе нравится делать?","options":["Рисовать","Считать"],"mood":"talk"}', resolve } = {}) {
  const state = { resolved: [], clients: [], provider: [], client: fakeClient(consent) };
  state.server = fakeServer(state.client.calls, reserve);
  const handler = createStudentPortalMobileEviHandler({
    async resolveActor(token) {
      state.resolved.push(token);
      return resolve ? resolve(token) : { status: "authenticated", actor };
    },
    createClient(token) {
      state.clients.push(token);
      return state.client;
    },
    core: { env, fetch: providerFetch(replyText, state.provider), sleep: async () => {}, serverClient: () => state.server, ...readers(state.client) },
  });
  return { handler, state };
}

function post(body, headers = { authorization: `Bearer ${TOKEN}` }, contentType = "application/json") {
  return new Request("https://app.evoadmissions.com/api/portal/mobile/evi", {
    method: "POST",
    headers: { "content-type": contentType, ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

test.beforeEach(() => {
  resetEviUniversityCatalog();
});

test("no token, a malformed token or another scheme: 401 before anything is read or resolved", async () => {
  const { handler, state } = harness();
  for (const headers of [{}, { authorization: "Bearer" }, { authorization: "Bearer not-a-jwt" }, { authorization: `Basic ${TOKEN}` }, { authorization: `Bearer ${TOKEN} extra` }]) {
    const response = await handler(post({ history: HISTORY }, headers));
    assert.equal(response.status, 401, JSON.stringify(headers));
    assert.deepEqual(await response.json(), { error: "unauthorized" });
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("set-cookie"), null);
  }
  assert.deepEqual(state.resolved, []);
  assert.deepEqual(state.provider, []);
});

test("an expired or rejected session is 401; a staff account or any non-student is 403; an unavailable authority is 503", async () => {
  const outcomes = [
    [{ status: "invalid", actor: null, reason: "supabase_session_invalid" }, 401],
    [{ status: "anonymous", actor: null }, 401],
    [{ status: "invalid", actor: null, reason: "student_authority_invalid" }, 403],
    [{ status: "invalid", actor: null, reason: "student_authority_unavailable" }, 503],
  ];
  for (const [result, status] of outcomes) {
    const { handler, state } = harness({ resolve: () => result });
    const response = await handler(post({ history: HISTORY }));
    assert.equal(response.status, status, JSON.stringify(result));
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(state.clients, [], "no database client is opened for a refused caller");
    assert.deepEqual(state.provider, [], "the model is never called for a refused caller");
  }
});

test("the body: one JSON object with only history and an optional ru/ky locale, bounded in size", async () => {
  const { handler, state } = harness();
  const bad = [
    post({ history: HISTORY }, { authorization: `Bearer ${TOKEN}` }, "text/plain"),
    post("not json"),
    post("[]"),
    post({}),
    post({ history: HISTORY, extra: true }),
    post({ history: HISTORY, locale: "en" }),
    post({ history: HISTORY, locale: 7 }),
    post({ history: HISTORY, pad: "x".repeat(130 * 1024) }),
    post({ history: HISTORY }, { authorization: `Bearer ${TOKEN}`, "content-length": String(200 * 1024) }),
  ];
  for (const request of bad) {
    const response = await handler(request);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid_request" });
  }
  assert.deepEqual(state.provider, []);
  assert.equal(state.client.calls.length, 0, "nothing is read for a malformed request");
});

test("history is validated by the same parser as the web: a bad shape is «invalid», a long chat is «limit»; the model is not called", async () => {
  const { handler, state } = harness();
  const invalid = [
    [],
    [{ role: "user", content: "Привет" }],
    [{ role: "assistant", content: "Привет" }],
    [{ role: "assistant", content: "Привет" }, { role: "user", content: "" }],
    [{ role: "assistant", content: "Привет" }, { role: "system", content: "x" }],
    [{ role: "assistant", content: "Привет" }, { role: "user", content: "я".repeat(501) }],
    "history",
  ];
  for (const history of invalid) {
    const response = await handler(post({ history }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: false, reason: "invalid" }, JSON.stringify(history).slice(0, 60));
  }
  const long = Array.from({ length: EVI_LIMITS.maxTurns + 1 }, (_, index) => ({ role: index % 2 === 0 ? "assistant" : "user", content: "ок" }));
  assert.deepEqual(await (await handler(post({ history: long }))).json(), { ok: false, reason: "limit" });
  assert.deepEqual(state.provider, []);
  assert.equal(state.client.calls.length, 0, "the shape is checked before the database is read");
});

test("a withdrawn or outdated AI consent gives the same «consent» result as the web, without a model call", async () => {
  for (const consent of [DECLINED, OLD_POLICY, { ...GRANTED, status: null, policyVersion: null, decidedAt: null }]) {
    const { handler, state } = harness({ consent });
    const response = await handler(post({ history: HISTORY }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: false, reason: "consent" });
    assert.deepEqual(state.provider, []);
    assert.deepEqual(state.client.calls, ["portal_ai_consent_get_v1"], "only the own consent row is read");
  }
  // Чтение согласия не удалось — «error», а не «согласие есть».
  const failing = createStudentPortalMobileEviHandler({
    resolveActor: async () => ({ status: "authenticated", actor: STUDENT }),
    createClient: () => ({ schema: () => ({ rpc: async () => ({ data: null, error: { code: "XX000" } }) }) }),
    core: { env: ENV, fetch: providerFetch("{}"), sleep: async () => {}, ...readers({ calls: [] }) },
  });
  assert.deepEqual(await (await failing(post({ history: HISTORY }))).json(), { ok: false, reason: "error" });
});

test("no Эви key on the server: «unavailable», and no rate slot is spent", async () => {
  const { handler, state } = harness({ env: {} });
  assert.deepEqual(await (await handler(post({ history: HISTORY }))).json(), { ok: false, reason: "unavailable" });
  assert.deepEqual(state.provider, []);
});

test("happy path: the student's own client is built from the token, the model gets the chat, and the answer is the web's EviActionResult", async () => {
  const { handler, state } = harness();
  const response = await handler(post({ history: HISTORY, locale: "ky" }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("set-cookie"), null);
  assert.deepEqual(await response.json(), {
    ok: true,
    answer: { message: "Что тебе нравится делать?", mood: "talk", options: ["Рисовать", "Считать"], multi: false, results: null, links: [] },
  });
  assert.deepEqual(state.resolved, [TOKEN]);
  assert.deepEqual(state.clients, [TOKEN], "database reads carry the student's own token");
  assert.deepEqual(state.client.calls, ["portal_ai_consent_get_v1", "reserve_evi_answer_v1", "catalog:own-client", "orvis:own-client"], "consent, slot, catalogue and test, in that order");
  assert.deepEqual(state.server.calls, [["reserve_evi_answer_v1", { p_organization_id: STUDENT.organizationId, p_membership_id: STUDENT.membershipId }]], "the slot is taken for the signed-in student, not for anyone the body names");
  assert.equal(state.provider.length, 1);
  const [{ url, init }] = state.provider;
  assert.equal(url, "https://api.anthropic.com/v1/messages");
  assert.equal(init.headers["x-api-key"], KEY);
  const sent = JSON.parse(init.body);
  assert.equal(sent.model, "claude-sonnet-5-5");
  // Разговор: заметка кабинета, затем реплики; реплики Эви уходят в форме JSON. Ничего о деле и профиле.
  assert.deepEqual(sent.messages.slice(1), [{ role: "assistant", content: '{"message":"Привет! Начнём?"}' }, { role: "user", content: "Начнём!" }]);
  assert.match(sent.system[0].text, /непонятно — по-кыргызски\./u, "the app's locale reaches the prompt");
  assert.doesNotMatch(init.body, new RegExp(`${STUDENT.authUserId}|${STUDENT.organizationId}|${TOKEN}`, "u"));
  assert.deepEqual(sent.tools.map((tool) => tool.name), ["search_universities", "university_details"]);
});

test("a tool round: Эви searches the catalogue with the student's own client, and the reply links only what exists", async () => {
  const client = fakeCatalogClient({ portal_ai_consent_get_v1: () => GRANTED });
  const answers = [
    { stop_reason: "tool_use", content: [{ type: "thinking", thinking: "", signature: "sig" }, { type: "tool_use", id: "toolu_1", name: "search_universities", input: { country: "MY" } }] },
    {
      stop_reason: "end_turn",
      content: [{ type: "text", text: JSON.stringify({ message: "Нашлось два.", links: [{ kind: "university", ref: MY_ID }, { kind: "university", ref: "55555555-5555-4555-8555-555555555555" }] }) }],
    },
  ];
  const requests = [];
  const result = await runEviTurn(
    { history: HISTORY, actor: STUDENT, client, locale: "ru" },
    {
      env: ENV,
      sleep: async () => {},
      serverClient: () => fakeServer(client.calls),
      fetch: async (_url, init) => {
        requests.push(JSON.parse(init.body));
        return new Response(JSON.stringify(answers[requests.length - 1]), { status: 200 });
      },
      ...readers(client),
    },
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.answer.links, [{ kind: "university", id: MY_ID, label: "Demo Kuala Lumpur University" }]);
  assert.equal(requests.length, 2);
  const [assistant, toolResult] = requests[1].messages.slice(-2);
  assert.deepEqual(assistant.content, answers[0].content, "the model's turn goes back unchanged, thinking included");
  assert.equal(toolResult.content[0].tool_use_id, "toolu_1");
  assert.equal(JSON.parse(toolResult.content[0].content).found, 2);
  assert.ok(client.calls.includes("platform.student_university_index_v1"), "the catalogue is read with the student's client");
});

test("a three-card result is mapped to the catalogue in the student's language", async () => {
  const picks = BODIES.slice(0, 3).map((body) => ({ cardKey: body.id, why: "Подходит по интересам." }));
  const replyText = JSON.stringify({ message: "Придумал!", results: picks });
  const { handler } = harness({ replyText });
  const body = await (await handler(post({ history: HISTORY, locale: "ky" }))).json();
  assert.equal(body.ok, true);
  assert.deepEqual(body.answer.results.map((result) => [result.cardId, result.cardKey, result.title]), BODIES.slice(0, 3).map((card, index) => [cardId(index), card.id, card.title_ky]));
  assert.equal(body.answer.mood, "eureka");
  // Карточка вне каталога отвергает весь ответ — не выдумка.
  const unknown = harness({ replyText: JSON.stringify({ message: "x", results: picks.map((pick) => ({ ...pick, cardKey: "no-such-card" })) }) });
  assert.deepEqual(await (await unknown.handler(post({ history: HISTORY }))).json(), { ok: false, reason: "error" });
});

test("model failures keep the web's mapping: refusal → invalid, key revoked → unavailable, overload → busy", async () => {
  const cases = [[{ stop_reason: "refusal", content: [] }, 200, "invalid"], [{}, 401, "unavailable"], [{}, 429, "busy"], [{}, 500, "error"]];
  for (const [payload, status, reason] of cases) {
    const client = fakeClient();
    const result = await runEviTurn(
      { history: HISTORY, actor: STUDENT, client, locale: "ru" },
      { env: ENV, sleep: async () => {}, serverClient: () => fakeServer(client.calls), fetch: async () => new Response(JSON.stringify(payload), { status }), ...readers(client) },
    );
    assert.deepEqual(result, { ok: false, reason }, `${status} ${reason}`);
  }
});

test("the database decides the limit: one slot per answer, taken after consent and before the model; a refusal never reaches the model", async () => {
  const first = harness();
  assert.equal((await (await first.handler(post({ history: HISTORY }))).json()).ok, true);
  assert.deepEqual(first.state.client.calls.slice(0, 2), ["portal_ai_consent_get_v1", "reserve_evi_answer_v1"]);
  assert.equal(first.state.client.calls.filter((call) => call === "reserve_evi_answer_v1").length, 1);
  assert.equal(first.state.provider.length, 1);
  const refusals = [
    [() => ({ data: { reserved: false, limit: "window" }, error: null }), { ok: false, reason: "busy" }],
    // Суточный лимит — то же «busy» с отметкой: выпущенное приложение без неё покажет «подождите», новое — «до завтра».
    [() => ({ data: { reserved: false, limit: "day" }, error: null }), { ok: false, reason: "busy", untilTomorrow: true }],
    [() => ({ data: null, error: { code: "42501" } }), { ok: false, reason: "error" }],
    [() => { throw new Error("network"); }, { ok: false, reason: "error" }],
    [() => ({ data: { reserved: false, limit: "month" }, error: null }), { ok: false, reason: "error" }],
    [() => ({ data: "yes", error: null }), { ok: false, reason: "error" }],
  ];
  for (const [reserve, expected] of refusals) {
    const { handler, state } = harness({ reserve });
    assert.deepEqual(await (await handler(post({ history: HISTORY }))).json(), expected, JSON.stringify(expected));
    assert.equal(state.provider.length, 0, "no model call without a slot");
  }
  // Сервер без секретного ключа базу спросить не может — тоже отказ и без модели.
  const client = fakeClient();
  const provider = [];
  const noKey = await runEviTurn(
    { history: HISTORY, actor: STUDENT, client, locale: "ru" },
    { env: ENV, sleep: async () => {}, fetch: providerFetch("{}", provider), serverClient: () => { throw new Error("missing_supabase_secret_key"); }, ...readers(client) },
  );
  assert.deepEqual(noKey, { ok: false, reason: "error" });
  assert.equal(provider.length, 0);
});

test("no slot is spent when Эви would not answer anyway: broken history, no consent, no key", async () => {
  for (const options of [{ consent: DECLINED }, { consent: OLD_POLICY }, { env: {} }]) {
    const { handler, state } = harness(options);
    assert.equal((await (await handler(post({ history: HISTORY }))).json()).ok, false, JSON.stringify(options));
    assert.deepEqual(state.server.calls, [], JSON.stringify(options));
  }
  const { handler, state } = harness();
  assert.equal((await (await handler(post({ history: [{ role: "system", content: "x" }] }))).json()).ok, false);
  assert.deepEqual(state.server.calls, []);
});

test("route contract: a connected Student path for POST (the turn) and GET (the status) only, never public, no look-alikes", () => {
  const path = "/api/portal/mobile/evi";
  for (const method of ["POST", "GET"]) {
    assert.equal(isConnectedStudentPortalApi(path, method), true, method);
    assert.equal(isPublicStudentRegistrationApi(path, method), false, method);
  }
  for (const method of ["PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"]) assert.equal(isConnectedStudentPortalApi(path, method), false, method);
  for (const variant of [`${path}/`, `${path}/x`, path.toUpperCase(), "/api/portal/mobile/evi2", "/api/portal/mobile/evi/status"]) {
    for (const method of ["POST", "GET"]) {
      assert.equal(isConnectedStudentPortalApi(variant, method) || isPublicStudentRegistrationApi(variant, method), false, `${method} ${variant}`);
    }
  }
});

test("the route file exports exactly POST (the turn) and GET (the status) on the node runtime, and web and mobile share one core", () => {
  const route = read("src/app/api/portal/mobile/evi/route.ts");
  assert.match(route, /export const POST = createStudentPortalMobileEviHandler\(\);/u);
  assert.match(route, /export const GET = createStudentPortalMobileEviStatusHandler\(\);/u);
  assert.match(route, /export const runtime = "nodejs";/u);
  assert.match(route, /export const dynamic = "force-dynamic";/u);
  assert.deepEqual([...route.matchAll(/^export const ([A-Za-z]+) =/gmu)].map((match) => match[1]).sort(), ["GET", "POST", "dynamic", "runtime"]);
  assert.doesNotMatch(route, /export (?:async )?function|export const (?:PUT|DELETE|PATCH|HEAD|OPTIONS)\b/u);
  const handler = read("src/lib/server/student-portal-mobile-evi-route-handler.ts");
  assert.match(handler, /resolveStudentPortalBearerActor/u);
  assert.match(handler, /createSupabaseBearerServerClient/u);
  assert.doesNotMatch(handler, /cookies\(|createSupabaseServerClient|console\./u, "no cookie path, no logging");
  assert.doesNotMatch(handler, /eviSystemPrompt|callEviModel|reserveEviAnswer/u, "no prompt, model or limiter code of its own");
});

// ---------------------------------------------------------------------------------------------------------------------
// GET: «есть ли у сервера ключ Эви» (приложение не предлагает разговор, который заведомо не ответит, как страница «Профессий»)

const STATUS_URL = "https://app.evoadmissions.com/api/portal/mobile/evi";
const get = (headers = { authorization: `Bearer ${TOKEN}` }, method = "GET") => new Request(STATUS_URL, { method, headers });

function statusHarness({ env = ENV, resolve } = {}) {
  const state = { resolved: [] };
  const handler = createStudentPortalMobileEviStatusHandler({
    async resolveActor(token) {
      state.resolved.push(token);
      return resolve ? resolve(token) : { status: "authenticated", actor: STUDENT };
    },
    env,
  });
  return { handler, state };
}

test("status: no token, a malformed token or another scheme is 401 before anything is resolved; cookies are never read or set", async () => {
  const { handler, state } = statusHarness();
  for (const headers of [{}, { authorization: "Bearer" }, { authorization: "Bearer not-a-jwt" }, { authorization: `Basic ${TOKEN}` }, { authorization: `Bearer ${TOKEN} extra` }, { cookie: "sb-access-token=abc; sb-refresh-token=def" }]) {
    const response = await handler(get(headers));
    assert.equal(response.status, 401, JSON.stringify(headers));
    assert.deepEqual(await response.json(), { error: "unauthorized" });
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("set-cookie"), null);
  }
  assert.deepEqual(state.resolved, []);
});

test("status: an expired or rejected session is 401, a staff account or any non-student is 403, an unavailable authority is 503 - as for the turn", async () => {
  const outcomes = [
    [{ status: "invalid", actor: null, reason: "supabase_session_invalid" }, 401, "unauthorized"],
    [{ status: "anonymous", actor: null }, 401, "unauthorized"],
    [{ status: "invalid", actor: null, reason: "student_authority_invalid" }, 403, "not_a_student"],
    [{ status: "invalid", actor: null, reason: "student_authority_unavailable" }, 503, "unavailable"],
  ];
  for (const [result, status, error] of outcomes) {
    const { handler } = statusHarness({ resolve: () => result });
    const response = await handler(get());
    assert.equal(response.status, status, JSON.stringify(result));
    assert.deepEqual(await response.json(), { error });
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("set-cookie"), null);
    // Отказ тем же словом, что у POST: приложение не отличает два маршрута по тексту ошибки.
    const turn = harness({ resolve: () => result });
    const turnResponse = await turn.handler(post({ history: HISTORY }));
    assert.equal(turnResponse.status, status);
    assert.deepEqual(await turnResponse.json(), { error });
  }
});

test("status: with the key set on the server the answer is exactly { available: true }, uncached, and never carries the key", async () => {
  const { handler, state } = statusHarness();
  const response = await handler(get());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("set-cookie"), null);
  const text = await response.text();
  assert.deepEqual(JSON.parse(text), { available: true });
  assert.deepEqual(Object.keys(JSON.parse(text)), ["available"]);
  assert.ok(!text.includes(KEY) && !text.includes("sk-ant"), "the key is never part of the answer");
  assert.deepEqual(state.resolved, [TOKEN], "the caller is verified with the token before the flag is read");
});

test("status: no key, an empty key or a blank key on the server is { available: false } - the same check the web page makes", async () => {
  for (const env of [{}, { EVO_EVI_ANTHROPIC_API_KEY: "" }, { EVO_EVI_ANTHROPIC_API_KEY: "   " }, { EVO_EVI_ANTHROPIC_API_KEY: undefined }, { OTHER_KEY: KEY }]) {
    const { handler } = statusHarness({ env });
    const response = await handler(get());
    assert.equal(response.status, 200, JSON.stringify(env));
    assert.deepEqual(await response.json(), { available: false }, JSON.stringify(env));
    // Совпадение с проверкой страницы веба (`readEviApiKey(process.env) !== null`), а не вторая своя.
    assert.equal(readEviApiKey(env) !== null, false);
  }
  for (const env of [ENV, { EVO_EVI_ANTHROPIC_API_KEY: ` ${KEY} ` }]) {
    assert.equal(readEviApiKey(env) !== null, true);
    assert.deepEqual(await (await statusHarness({ env }).handler(get())).json(), { available: true });
  }
});

test("status: without an injected environment the flag follows the server's process.env at the time of each request", async () => {
  const before = process.env.EVO_EVI_ANTHROPIC_API_KEY;
  try {
    const handler = createStudentPortalMobileEviStatusHandler({ resolveActor: async () => ({ status: "authenticated", actor: STUDENT }) });
    delete process.env.EVO_EVI_ANTHROPIC_API_KEY;
    assert.deepEqual(await (await handler(get())).json(), { available: false });
    process.env.EVO_EVI_ANTHROPIC_API_KEY = KEY;
    assert.deepEqual(await (await handler(get())).json(), { available: true });
  } finally {
    if (before === undefined) delete process.env.EVO_EVI_ANTHROPIC_API_KEY; else process.env.EVO_EVI_ANTHROPIC_API_KEY = before;
  }
});

test("status: it is read-only - no database, model or network call, so no answer is spent", async () => {
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (...args) => { calls.push(args); throw new Error("the status route must not call the network"); };
  try {
    const { handler } = statusHarness();
    for (let index = 0; index < 5; index += 1) assert.deepEqual(await (await handler(get())).json(), { available: true });
    assert.deepEqual(calls, []);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("status: the web page and the status route use one key check, so «Эви отвечает» cannot drift between them", () => {
  const page = read("src/app/(portal)/portal/professions/page.tsx");
  assert.match(page, /const eviOnline = readEviApiKey\(process\.env\) !== null;/u);
  assert.match(page, /import \{ eviOwnerKey, readEviApiKey \} from "@\/lib\/server\/evi\/messages";/u);
  assert.match(read("src/lib/server/student-portal-mobile-evi-route-handler.ts"), /import \{ readEviApiKey, type Env \} from "\.\/evi\/messages\.ts";/u);
  // Ядро разговора берёт ключ той же функцией: без ключа ход отвечает «unavailable», и это то же состояние.
  assert.match(read("src/lib/portal/evi-core.ts"), /readEviApiKey\(dependencies\.env \?\? process\.env\)/u);
});

test("status: nothing is read from the request body or its content type", async () => {
  const { handler } = statusHarness();
  // Метод выбирает Next по экспорту маршрута; обработчик тело не читает, лишний заголовок ничего не меняет.
  const response = await handler(new Request(STATUS_URL, { method: "GET", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" } }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { available: true });
});
