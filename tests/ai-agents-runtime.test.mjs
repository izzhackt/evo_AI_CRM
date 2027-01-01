// «ИИ-агенты» на Claude Managed Agents: рантайм CRM — клиент Claude, синхронизация, запуски,
// опрос, сверка, решения по черновикам, отправка WhatsApp, хеш конфигурации
// (docs/design/ai-agents/contract.md §C). Всё на подставном fetch по форме документации
// (platform.claude.com/docs/en/managed-agents, 22.10.2026) и подставных RPC; живого Claude API,
// WhatsApp и боевой базы здесь нет — это техническая проверка кода, не приёмка у провайдера.
//
// node --conditions=react-server --experimental-strip-types --test tests/ai-agents-runtime.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { AI_AGENT_PROHIBITIONS, effectiveAiAgentInstructions } from "../src/content/ai-agents/index.ts";
import { AnthropicApiError, createAnthropicClient } from "../src/lib/server/ai-agents/anthropic.ts";
import {
  ANTHROPIC_API_BASE_URL,
  ANTHROPIC_API_VERSION,
  anthropicHeaders,
  sendAnthropicRequest,
} from "../src/lib/integrations/anthropic.ts";
import { computeAiAgentConfigHash, resolveAiAgentsMcpUrl } from "../src/lib/server/ai-agents/config-hash.ts";
import { readDefaultRunBudgetUsd, sessionBudget } from "../src/lib/server/ai-agents/env.ts";
import { resetAiAgentReconcileMemory } from "../src/lib/server/ai-agents/runs.ts";
import {
  aiAgentsRuntimeAvailability,
  decideAiAgentDraft,
  followUpAiAgentRun,
  interruptAiAgentRun,
  loadAiAgentRunTranscript,
  pollAiAgentRun,
  reconcileAiAgentRuns,
  startAiAgentRun,
  syncAiAgent,
} from "../src/lib/server/ai-agents/runtime.ts";
import {
  aiAgentSendStepId,
  parseAiAgentWhatsAppAuthorization,
  sendAiAgentWhatsAppDraft,
} from "../src/lib/server/ai-agents/whatsapp-send.ts";
import {
  ADMIN_ID, CLAUDE_TEST_KEY, DRAFT_ID, NOW, ORG, REQ_ID, RUN_ID, STAFF_ID,
  actor, claudeError, fakeClaude, fakeRpc, runtimeDeps, sha256,
} from "./ai-agents-fakes.mjs";

const DEFAULT_MCP = "https://crm.evoadmissions.com/api/mcp/v1";
const NOW_ISO = new Date(NOW).toISOString();
const t = (seconds) => `2026-10-22T10:00:${String(seconds).padStart(2, "0")}.000Z`;

/* ------------------------------------------------------------------ клиент Claude */

test("anthropic: заголовки, ?beta=true только где нужно, параметры списка событий", async () => {
  const claude = fakeClaude({
    "POST /v1/agents": { id: "agent_1", version: 1 },
    "GET /v1/sessions/sesn_1/events": { data: [], next_page: null },
  });
  const client = createAnthropicClient({ fetch: claude.fetch, apiKey: CLAUDE_TEST_KEY });
  await client.agents.create({ name: "x" });
  await client.sessions.listEvents("sesn_1", { order: "asc", limit: 100, createdAtGte: t(4), types: ["agent.message", "session.status_idle"], page: "p2" });
  const [create, events] = claude.calls;
  assert.equal(create.headers["x-api-key"], CLAUDE_TEST_KEY);
  assert.equal(create.headers["anthropic-version"], "2023-06-01");
  assert.equal(create.headers["anthropic-beta"], "managed-agents-2026-04-01");
  assert.equal(create.headers["content-type"], "application/json");
  assert.equal(create.search, "", "agents без ?beta=true");
  assert.equal(events.queryAll.get("beta"), "true");
  assert.deepEqual([events.query.order, events.query.limit, events.query["created_at[gte]"], events.query.page], ["asc", "100", t(4), "p2"]);
  assert.deepEqual(events.queryAll.getAll("types[]"), ["agent.message", "session.status_idle"]);
});

test("anthropic: 429 повторяется с учётом retry-after, GET на 5xx повторяется, создание сессии на 5xx — нет", async () => {
  const delays = [];
  let attempts = 0;
  const claude = fakeClaude({
    "GET /v1/sessions/sesn_1": () => {
      attempts += 1;
      return attempts < 3
        ? new Response(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "slow" } }), { status: 429, headers: { "retry-after": "2" } })
        : { id: "sesn_1", status: "idle" };
    },
    "POST /v1/sessions": claudeError(500, "api_error", "boom"),
    "GET /v1/agents/agent_1": claudeError(503, "overloaded_error", "later"),
  });
  const client = createAnthropicClient({ fetch: claude.fetch, apiKey: CLAUDE_TEST_KEY, sleep: async (ms) => { delays.push(ms); } });
  assert.deepEqual(await client.sessions.get("sesn_1"), { id: "sesn_1", status: "idle" });
  assert.deepEqual(delays, [2000, 2000], "retry-after 2 с побеждает базовую паузу 400/1200 мс");

  await assert.rejects(client.sessions.create({ agent: "a" }), (error) => error instanceof AnthropicApiError && error.status === 500 && error.type === "api_error");
  assert.equal(claude.callsFor("POST", "/v1/sessions").length, 1, "вторая сессия от повтора запрещена");

  await assert.rejects(client.agents.get("agent_1"), (error) => error.status === 503);
  assert.equal(claude.callsFor("GET", "/v1/agents/agent_1").length, 3, "чтение: попытка и два повтора");
});

test("anthropic: сетевая ошибка и ошибка API — понятные типы, ключа в сообщении нет", async () => {
  const down = createAnthropicClient({ fetch: async () => { throw new TypeError("fetch failed"); }, apiKey: CLAUDE_TEST_KEY, sleep: async () => {} });
  await assert.rejects(down.agents.get("agent_1"), (error) => {
    assert.equal(error.status, 0);
    assert.equal(error.type, "network_error");
    assert.ok(!error.message.includes(CLAUDE_TEST_KEY));
    return true;
  });
  const claude = fakeClaude({ "GET /v1/agents/agent_x": claudeError(401, "authentication_error", "invalid x-api-key") });
  const client = createAnthropicClient({ fetch: claude.fetch, apiKey: CLAUDE_TEST_KEY });
  await assert.rejects(client.agents.get("agent_x"), (error) => error.status === 401 && error.type === "authentication_error" && !error.message.includes(CLAUDE_TEST_KEY));
});

test("anthropic: списки читаются постранично по next_page", async () => {
  let page = 0;
  const claude = fakeClaude({
    "GET /v1/environments": (call) => {
      page += 1;
      return call.query.page === "next" ? { data: [{ id: "env_2" }], next_page: null } : { data: [{ id: "env_1" }], next_page: "next" };
    },
  });
  const client = createAnthropicClient({ fetch: claude.fetch, apiKey: CLAUDE_TEST_KEY });
  assert.deepEqual((await client.environments.list()).map((item) => item.id), ["env_1", "env_2"]);
  assert.equal(page, 2);
});

/* ---------------------------------------------------------------- хеш и окружение */

test("config-hash: стабилен, меняется от каждого поля, расписание учитывается только у включённого агента", () => {
  const base = {
    key: "director", title: "Директор / Аналитик", model: "claude-sonnet-5-5", instructionsOverride: "Ты аналитик.",
    scheduleCron: "0 9 * * 1", scheduleTz: "Asia/Bishkek", schedulePromptOverride: "Отчёт.", enabled: true, mcpUrl: DEFAULT_MCP,
  };
  const hash = computeAiAgentConfigHash(base);
  assert.match(hash, /^[0-9a-f]{64}$/u);
  assert.equal(computeAiAgentConfigHash({ ...base }), hash);
  for (const change of [
    { title: "Другое имя" }, { model: "claude-opus-5-5" }, { instructionsOverride: "Другая инструкция." }, { scheduleCron: "0 8 * * 1" },
    { scheduleTz: "Asia/Almaty" }, { schedulePromptOverride: "Другой отчёт." }, { enabled: false }, { mcpUrl: "https://other.example.test/api/mcp/v1" },
  ]) {
    assert.notEqual(computeAiAgentConfigHash({ ...base, ...change }), hash, JSON.stringify(change));
  }
  const off = computeAiAgentConfigHash({ ...base, enabled: false });
  assert.equal(computeAiAgentConfigHash({ ...base, enabled: false, scheduleCron: "5 5 * * *", schedulePromptOverride: "x" }), off, "у выключенного агента расписание в хеш не входит");
  assert.equal(computeAiAgentConfigHash({ ...base, scheduleCron: null }), computeAiAgentConfigHash({ ...base, scheduleCron: null, schedulePromptOverride: "y", scheduleTz: "UTC" }));
});

test("config-hash: адрес MCP — https, без query и учётных данных, без завершающего «/»", () => {
  assert.equal(resolveAiAgentsMcpUrl({}), DEFAULT_MCP);
  assert.equal(resolveAiAgentsMcpUrl({ EVO_AI_AGENTS_MCP_URL: " " }), DEFAULT_MCP);
  assert.equal(resolveAiAgentsMcpUrl({ EVO_AI_AGENTS_MCP_URL: "https://CRM.Example.test:443/api/mcp/v1/" }), "https://crm.example.test/api/mcp/v1");
  for (const bad of ["http://crm.example.test/api/mcp/v1", "https://u:p@crm.example.test/x", "https://crm.example.test/x?a=1", "https://crm.example.test/x#f", "https://crm.example.test/x?", "not a url"]) {
    assert.throws(() => resolveAiAgentsMcpUrl({ EVO_AI_AGENTS_MCP_URL: bad }), /ai_agents_mcp_url_invalid/u, bad);
  }
});

test("env: потолок расхода сессии в центах строкой, значение по умолчанию и граница 0..100, доступность по ключу", () => {
  assert.deepEqual(sessionBudget(5), { type: "limit", max_list_cost: { amount: "500", currency: "USD" } });
  assert.equal(sessionBudget(0.5).max_list_cost.amount, "50");
  assert.equal(sessionBudget(0.001).max_list_cost.amount, "1");
  assert.equal(sessionBudget(0), null);
  assert.equal(sessionBudget(-1), null);
  assert.equal(readDefaultRunBudgetUsd({}), 5);
  assert.equal(readDefaultRunBudgetUsd({ EVO_AI_AGENTS_RUN_BUDGET_USD: "0" }), 0);
  assert.equal(readDefaultRunBudgetUsd({ EVO_AI_AGENTS_RUN_BUDGET_USD: "12.5" }), 12.5);
  assert.equal(readDefaultRunBudgetUsd({ EVO_AI_AGENTS_RUN_BUDGET_USD: "101" }), 5);
  assert.equal(readDefaultRunBudgetUsd({ EVO_AI_AGENTS_RUN_BUDGET_USD: "дорого" }), 5);
  assert.deepEqual(aiAgentsRuntimeAvailability({}), { configured: false, reason: "api_key_missing" });
  assert.deepEqual(aiAgentsRuntimeAvailability({ EVO_ANTHROPIC_API_KEY: "  " }), { configured: false, reason: "api_key_missing" });
  assert.deepEqual(aiAgentsRuntimeAvailability({ EVO_ANTHROPIC_API_KEY: CLAUDE_TEST_KEY }), { configured: true, reason: null });
});

/* ------------------------------------------------------------- синхронизация */

const FRESH_CONFIG = {
  key: "director", title: "Директор / Аналитик", roleLine: "Считает продажи и воронку", model: "claude-sonnet-5-5",
  instructionsOverride: "Ты аналитик EVO. Работай только с данными CRM.", scheduleCron: "0 9 * * 1", scheduleTz: "Asia/Bishkek",
  schedulePromptOverride: "Подготовь недельный отчёт и опубликуй его.", enabled: true, runBudgetUsd: 5,
  claudeAgentId: null, claudeAgentVersion: null, environmentId: null, vaultId: null, credentialId: null, deploymentId: null,
  mcpUrl: null, configHash: null, tokenFingerprint: null, syncStatus: "never",
};
const SYNCED_CONFIG = {
  ...FRESH_CONFIG, claudeAgentId: "agent_old", claudeAgentVersion: 4, environmentId: "env_old", vaultId: "vlt_old",
  credentialId: "vcrd_old", deploymentId: "depl_old", mcpUrl: DEFAULT_MCP, syncStatus: "ok",
};

function syncSetup({ config = FRESH_CONFIG, routes = {}, noKey = false, servicePatch = {} } = {}) {
  const service = fakeRpc({
    ai_agent_runtime_get_v1: () => ({ data: config }),
    ai_agent_runtime_sync_record_v1: () => ({ data: { ok: true } }),
    ai_agent_runtime_token_set_v1: () => ({ data: { tokenFingerprint: "abcdef012345" } }),
    ...servicePatch,
  });
  const claude = fakeClaude({
    "GET /v1/environments": { data: [] },
    "POST /v1/environments": { id: "env_new" },
    "GET /v1/vaults": { data: [] },
    "POST /v1/vaults": { id: "vlt_new" },
    "POST /v1/vaults/:v/credentials": { id: "vcrd_new" },
    "POST /v1/vaults/:v/credentials/:c": { id: "vcrd_old" },
    "POST /v1/vaults/:v/credentials/:c/archive": { id: "vcrd_old", archived_at: NOW_ISO },
    "GET /v1/agents": { data: [] },
    "POST /v1/agents": { id: "agent_new", version: 1 },
    "GET /v1/agents/:a": { id: "agent_old", version: 4, archived_at: null },
    "POST /v1/agents/:a": { id: "agent_old", version: 5 },
    "POST /v1/deployments": { id: "depl_new", status: "active" },
    "POST /v1/deployments/:d": { id: "depl_old", status: "active" },
    "POST /v1/deployments/:d/pause": { id: "depl_old", status: "paused" },
    "POST /v1/deployments/:d/unpause": { id: "depl_old", status: "active" },
    ...routes,
  });
  const { deps, logs } = runtimeDeps({ claude, service, noKey });
  return { service, claude, deps, logs, ctx: { staffClient: fakeRpc().client, actor: actor() } };
}

const records = (service) => service.called("ai_agent_runtime_sync_record_v1").map((call) => call.args.p_result);

test("sync с нуля: среда, vault, токен, агент, расписание; id пишутся по мере получения, токен только в vault", async () => {
  const { service, claude, deps, logs, ctx } = syncSetup();
  const result = await syncAiAgent(ctx, { key: "director", requestId: REQ_ID }, deps);
  assert.equal(result.ok, true);
  assert.deepEqual(result.created, { agent: true, environment: true, vault: true, deployment: true });
  assert.equal(result.tokenRotated, true);
  assert.equal(result.agentVersion, 1);
  assert.deepEqual(result.warnings, []);

  // Среда: сеть ограничена хостом MCP.
  const environment = claude.callsFor("POST", "/v1/environments")[0].body;
  assert.equal(environment.name, "evo-crm-agents");
  assert.deepEqual(environment.config, { type: "cloud", networking: { type: "limited", allowed_hosts: ["crm.evoadmissions.com"], allow_mcp_servers: true } });

  // Vault и креденшл: токен 43 символа base64url, в БД только его SHA-256.
  assert.deepEqual(claude.callsFor("POST", "/v1/vaults")[0].body, { display_name: "EVO CRM · director", metadata: { evo_agent_key: "director" } });
  const credential = claude.callsFor("POST", "/v1/vaults/vlt_new/credentials")[0].body;
  assert.equal(credential.auth.type, "static_bearer");
  assert.equal(credential.auth.mcp_server_url, DEFAULT_MCP);
  const token = credential.auth.token;
  assert.match(token, /^[A-Za-z0-9_-]{43}$/u);
  const stage = service.called("ai_agent_runtime_token_set_v1");
  assert.equal(stage.length, 1);
  assert.deepEqual([stage[0].args.p_mode, stage[0].args.p_new_sha256, stage[0].args.p_actor_membership_id], ["stage", sha256(token), ADMIN_ID]);

  // Агент: MCP-сервер, оба набора инструментов без подтверждений, метаданные.
  const agent = claude.callsFor("POST", "/v1/agents")[0].body;
  assert.equal(agent.name, "Директор / Аналитик");
  assert.deepEqual(agent.model, { id: "claude-sonnet-5-5" });
  assert.ok(agent.system.includes("Ты аналитик EVO. Работай только с данными CRM."));
  assert.deepEqual(agent.mcp_servers, [{ type: "url", name: "evo_crm", url: DEFAULT_MCP }]);
  const allow = { permission_policy: { type: "always_allow" } };
  // Интернета у агентов нет (24.10.2026): web_search и web_fetch выключены поштучно, bash и файловые остаются.
  assert.deepEqual(agent.tools, [
    {
      type: "agent_toolset_20260401",
      default_config: allow,
      configs: [{ name: "web_search", enabled: false }, { name: "web_fetch", enabled: false }],
    },
    { type: "mcp_toolset", mcp_server_name: "evo_crm", default_config: allow },
  ]);
  assert.equal(agent.metadata.evo_agent_key, "director");
  assert.match(agent.metadata.evo_config_hash, /^[0-9a-f]{64}$/u);

  // Расписание: cron, пояс, поручение, потолок 5 USD = "500" центов, vault.
  const deployment = claude.callsFor("POST", "/v1/deployments")[0];
  assert.equal(deployment.queryAll.get("beta"), "true");
  assert.deepEqual(deployment.body.schedule, { type: "cron", expression: "0 9 * * 1", timezone: "Asia/Bishkek" });
  assert.equal(deployment.body.agent, "agent_new");
  assert.equal(deployment.body.environment_id, "env_new");
  assert.deepEqual(deployment.body.vault_ids, ["vlt_new"]);
  assert.deepEqual(deployment.body.initial_events, [{ type: "user.message", content: [{ type: "text", text: "Подготовь недельный отчёт и опубликуй его." }] }]);
  assert.deepEqual(deployment.body.budget, { type: "limit", max_list_cost: { amount: "500", currency: "USD" } });

  // Запись в БД: pending → id по мере получения → ok с хешем, который видит интерфейс.
  const written = records(service);
  assert.deepEqual(written.map((item) => item.status), ["pending", "pending", "pending", "pending", "pending", "pending", "ok"]);
  const last = written.at(-1);
  assert.deepEqual(
    [last.claudeAgentId, last.agentVersion, last.environmentId, last.vaultId, last.credentialId, last.deploymentId, last.mcpUrl],
    ["agent_new", 1, "env_new", "vlt_new", "vcrd_new", "depl_new", DEFAULT_MCP],
  );
  assert.equal(last.configHash, agent.metadata.evo_config_hash);
  assert.equal(last.configHash, computeAiAgentConfigHash({
    key: "director", title: FRESH_CONFIG.title, model: FRESH_CONFIG.model, instructionsOverride: FRESH_CONFIG.instructionsOverride,
    scheduleCron: "0 9 * * 1", scheduleTz: "Asia/Bishkek", schedulePromptOverride: FRESH_CONFIG.schedulePromptOverride, enabled: true, mcpUrl: DEFAULT_MCP,
  }));

  // Токен нигде, кроме запроса в vault Claude: ни в БД, ни в журнале, ни в ответе.
  const everywhereElse = JSON.stringify([service.calls, logs, result]);
  assert.ok(!everywhereElse.includes(token));
  assert.ok(!JSON.stringify(claude.calls.filter((call) => call.path !== "/v1/vaults/vlt_new/credentials")).includes(token));
});

test("sync повторный: ничего не создаётся заново, агент обновляется по версии, токен остаётся", async () => {
  const { service, claude, deps, ctx } = syncSetup({ config: SYNCED_CONFIG, routes: {
    "POST /v1/deployments/:d": { id: "depl_old", status: "paused" },
  } });
  const result = await syncAiAgent(ctx, { key: "director", requestId: REQ_ID }, deps);
  assert.equal(result.ok, true);
  assert.deepEqual(result.created, { agent: false, environment: false, vault: false, deployment: false });
  assert.equal(result.tokenRotated, false);
  assert.equal(result.agentVersion, 5);
  assert.equal(service.called("ai_agent_runtime_token_set_v1").length, 0);
  assert.equal(claude.callsFor("POST", "/v1/environments").length + claude.callsFor("POST", "/v1/vaults").length + claude.callsFor("POST", "/v1/agents").length, 0);
  assert.equal(claude.callsFor("GET", "/v1/environments").length, 0);
  assert.equal(claude.callsFor("POST", "/v1/vaults/vlt_old/credentials").length, 0);
  assert.equal(claude.callsFor("GET", "/v1/agents/agent_old").length, 1);
  assert.equal(claude.callsFor("POST", "/v1/agents/agent_old")[0].body.version, 4);
  assert.equal(claude.callsFor("POST", "/v1/deployments/depl_old").length, 1);
  assert.equal(claude.callsFor("POST", "/v1/deployments/depl_old/unpause").length, 1, "расписание на паузе снимается с паузы");
  assert.equal(records(service).at(-1).status, "ok");
});

test("sync: 409 при обновлении агента — повтор с актуальной версией один раз", async () => {
  let reads = 0;
  let writes = 0;
  const { claude, deps, ctx } = syncSetup({ config: SYNCED_CONFIG, routes: {
    "GET /v1/agents/:a": () => { reads += 1; return { id: "agent_old", version: reads === 1 ? 4 : 6, archived_at: null }; },
    "POST /v1/agents/:a": () => { writes += 1; return writes === 1 ? claudeError(409, "conflict_error", "version mismatch") : { id: "agent_old", version: 7 }; },
  } });
  const result = await syncAiAgent(ctx, { key: "director", requestId: REQ_ID }, deps);
  assert.equal(result.ok, true);
  assert.equal(result.agentVersion, 7);
  assert.deepEqual(claude.callsFor("POST", "/v1/agents/agent_old").map((call) => call.body.version), [4, 6]);
});

test("sync: агент, архивированный в Claude, заменяется новым с предупреждением", async () => {
  const { claude, deps, ctx } = syncSetup({ config: SYNCED_CONFIG, routes: {
    "GET /v1/agents/:a": { id: "agent_old", version: 4, archived_at: NOW_ISO },
  } });
  const result = await syncAiAgent(ctx, { key: "director", requestId: REQ_ID }, deps);
  assert.equal(result.ok, true);
  assert.equal(result.created.agent, true);
  assert.equal(claude.callsFor("POST", "/v1/agents").length, 1);
  assert.match(result.warnings[0], /архивирован/u);
});

test("sync: ротация токена — обновляет креденшл в vault; при сбое Claude токен откатывается, статус error, токена в ответе нет", async () => {
  const ok = syncSetup({ config: SYNCED_CONFIG });
  const rotated = await syncAiAgent(ok.ctx, { key: "director", rotateToken: true, requestId: REQ_ID }, ok.deps);
  assert.equal(rotated.ok, true);
  assert.equal(rotated.tokenRotated, true);
  const update = ok.claude.callsFor("POST", "/v1/vaults/vlt_old/credentials/vcrd_old")[0].body;
  assert.equal(update.auth.type, "static_bearer");
  assert.match(update.auth.token, /^[A-Za-z0-9_-]{43}$/u);
  assert.equal(ok.service.called("ai_agent_runtime_token_set_v1")[0].args.p_new_sha256, sha256(update.auth.token));

  const broken = syncSetup({ config: SYNCED_CONFIG, routes: {
    "POST /v1/vaults/:v/credentials/:c": claudeError(500, "api_error", "vault is down"),
  } });
  const failed = await syncAiAgent(broken.ctx, { key: "director", rotateToken: true, requestId: REQ_ID }, broken.deps);
  assert.equal(failed.ok, false);
  assert.equal(failed.code, "anthropic_error");
  assert.deepEqual(broken.service.called("ai_agent_runtime_token_set_v1").map((call) => call.args.p_mode), ["stage", "restore"]);
  const final = records(broken.service).at(-1);
  assert.equal(final.status, "error");
  assert.match(final.error, /vault is down/u);
  assert.equal(broken.claude.callsFor("POST", "/v1/agents/agent_old").length, 0, "после сбоя токена агент не трогается");
  const sentToken = broken.claude.callsFor("POST", "/v1/vaults/vlt_old/credentials/vcrd_old")[0].body.auth.token;
  assert.ok(!JSON.stringify([failed, broken.service.calls, broken.logs]).includes(sentToken));
});

test("sync: смена адреса MCP — новый креденшл создаётся первым, старый архивируется, токен новый", async () => {
  const { service, claude, deps, ctx } = syncSetup({ config: { ...SYNCED_CONFIG, mcpUrl: "https://old.example.test/api/mcp/v1" } });
  const result = await syncAiAgent(ctx, { key: "director", requestId: REQ_ID }, deps);
  assert.equal(result.ok, true);
  assert.equal(result.tokenRotated, true);
  assert.match(result.warnings.join(" "), /Адрес MCP изменился/u);
  const order = claude.calls.filter((call) => call.path.includes("/credentials")).map((call) => `${call.method} ${call.path}`);
  assert.deepEqual(order, ["POST /v1/vaults/vlt_old/credentials", "POST /v1/vaults/vlt_old/credentials/vcrd_old/archive"]);
  assert.equal(claude.callsFor("POST", "/v1/vaults/vlt_old/credentials")[0].body.auth.mcp_server_url, DEFAULT_MCP);
  assert.equal(claude.callsFor("POST", "/v1/agents/agent_old")[0].body.mcp_servers[0].url, DEFAULT_MCP);
  const last = records(service).at(-1);
  assert.deepEqual([last.credentialId, last.mcpUrl], ["vcrd_new", DEFAULT_MCP]);
});

test("sync: адрес MCP уже занят в vault (409) — креденшл находится по адресу и получает новый токен", async () => {
  const { service, claude, deps, ctx } = syncSetup({
    config: { ...FRESH_CONFIG, environmentId: "env_old", vaultId: "vlt_old" },
    routes: {
      "POST /v1/vaults/:v/credentials": claudeError(409, "conflict_error", "duplicate mcp_server_url"),
      "GET /v1/vaults/:v/credentials": { data: [
        { id: "vcrd_gone", archived_at: NOW_ISO, auth: { type: "static_bearer", mcp_server_url: DEFAULT_MCP } },
        { id: "vcrd_exist", archived_at: null, auth: { type: "static_bearer", mcp_server_url: `${DEFAULT_MCP.toUpperCase().replace("HTTPS", "https")}/` } },
      ] },
      "POST /v1/vaults/:v/credentials/:c": { id: "vcrd_exist" },
    },
  });
  const result = await syncAiAgent(ctx, { key: "director", requestId: REQ_ID }, deps);
  assert.equal(result.ok, true);
  assert.equal(claude.callsFor("POST", "/v1/vaults/vlt_old/credentials/vcrd_exist").length, 1);
  assert.equal(records(service).at(-1).credentialId, "vcrd_exist");
});

test("sync: расписание останавливается, когда агент выключен или cron убран; без текста поручения — предупреждение", async () => {
  const off = syncSetup({ config: { ...SYNCED_CONFIG, enabled: false } });
  const stopped = await syncAiAgent(off.ctx, { key: "director", requestId: REQ_ID }, off.deps);
  assert.equal(stopped.ok, true);
  assert.equal(off.claude.callsFor("POST", "/v1/deployments/depl_old/pause").length, 1);
  assert.equal(off.claude.callsFor("POST", "/v1/deployments/depl_old").length, 0);
  assert.equal(records(off.service).at(-1).deploymentId, "depl_old", "id приостановленного расписания остаётся записанным");

  const noCron = syncSetup({ config: { ...SYNCED_CONFIG, scheduleCron: null } });
  assert.equal((await syncAiAgent(noCron.ctx, { key: "director", requestId: REQ_ID }, noCron.deps)).ok, true);
  assert.equal(noCron.claude.callsFor("POST", "/v1/deployments/depl_old/pause").length, 1);

  const alreadyPaused = syncSetup({ config: { ...SYNCED_CONFIG, enabled: false }, routes: {
    "POST /v1/deployments/:d/pause": claudeError(409, "conflict_error", "already paused"),
  } });
  assert.equal((await syncAiAgent(alreadyPaused.ctx, { key: "director", requestId: REQ_ID }, alreadyPaused.deps)).ok, true);

  const noPrompt = syncSetup({ config: { ...FRESH_CONFIG, key: "curator-cn", title: "Куратор Китай", scheduleCron: "0 8 * * *", schedulePromptOverride: null } });
  const warned = await syncAiAgent(noPrompt.ctx, { key: "curator-cn", requestId: REQ_ID }, noPrompt.deps);
  assert.equal(warned.ok, true);
  assert.match(warned.warnings.join(" "), /нет текста поручения/u);
  assert.equal(noPrompt.claude.callsFor("POST", "/v1/deployments").length, 0);
});

test("sync: отказы до обращения к Claude — нет ключа, не админ, просмотр роли; «Куратор ОАЭ» без своего текста идёт со стандартными правилами", async () => {
  const noKey = syncSetup({ noKey: true });
  const missing = await syncAiAgent(noKey.ctx, { key: "director", requestId: REQ_ID }, noKey.deps);
  assert.deepEqual([missing.ok, missing.code], [false, "api_key_missing"]);
  assert.equal(noKey.claude.calls.length + noKey.service.calls.length, 0);

  const staff = syncSetup();
  const forbidden = await syncAiAgent({ ...staff.ctx, actor: actor({ systemRole: "staff", membershipId: STAFF_ID }) }, { key: "director", requestId: REQ_ID }, staff.deps);
  assert.deepEqual([forbidden.ok, forbidden.code], [false, "forbidden"]);

  const preview = syncSetup();
  const previewed = await syncAiAgent({ ...preview.ctx, actor: actor({ presentationRole: "sales" }) }, { key: "director", requestId: REQ_ID }, preview.deps);
  assert.deepEqual([previewed.ok, previewed.code], [false, "preview_read_only"]);
  assert.equal(staff.claude.calls.length + preview.claude.calls.length, 0);

  // «Куратор ОАЭ» без своего текста: стандартные правила есть у всех семи агентов, синхронизация идёт с ними.
  const uae = syncSetup({ config: { ...FRESH_CONFIG, key: "curator-ae", title: "Куратор ОАЭ", instructionsOverride: null, scheduleCron: null, schedulePromptOverride: null, enabled: false } });
  const synced = await syncAiAgent(uae.ctx, { key: "curator-ae", requestId: REQ_ID }, uae.deps);
  assert.equal(synced.ok, true);
  assert.equal(uae.claude.callsFor("POST", "/v1/agents")[0].body.system, effectiveAiAgentInstructions("curator-ae", null));

  // Свои правила из CRM уходят в Claude вместе с общими запретами.
  const own = syncSetup({ config: { ...FRESH_CONFIG, instructionsOverride: "Свои правила директора." } });
  assert.equal((await syncAiAgent(own.ctx, { key: "director", requestId: REQ_ID }, own.deps)).ok, true);
  assert.equal(own.claude.callsFor("POST", "/v1/agents")[0].body.system, `Свои правила директора.\n\n---\n\n${AI_AGENT_PROHIBITIONS}`);
});

test("sync: ошибка Claude фиксируется статусом error без значений ключей; повторный запуск одновременно — conflict", async () => {
  const denied = syncSetup({ routes: { "GET /v1/environments": claudeError(401, "authentication_error", "invalid x-api-key") } });
  const result = await syncAiAgent(denied.ctx, { key: "director", requestId: REQ_ID }, denied.deps);
  assert.deepEqual([result.ok, result.code], [false, "anthropic_error"]);
  assert.match(result.message, /отклонил ключ/u);
  assert.ok(!JSON.stringify([result, denied.service.calls, denied.logs]).includes(CLAUDE_TEST_KEY));
  assert.equal(records(denied.service).at(-1).status, "error");

  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const slow = syncSetup({ routes: { "GET /v1/environments": async () => { await gate; return { data: [] }; } } });
  const first = syncAiAgent(slow.ctx, { key: "director", requestId: REQ_ID }, slow.deps);
  await new Promise((resolve) => setImmediate(resolve));
  const second = await syncAiAgent(slow.ctx, { key: "director", requestId: REQ_ID }, slow.deps);
  assert.deepEqual([second.ok, second.code], [false, "conflict"]);
  release();
  assert.equal((await first).ok, true);
});

/* ------------------------------------------- аренда среды (миграция 318, ревью #1290) */

const CLAIM_TOKEN = "77777777-7777-4777-8777-777777777777";

test("sync: среда под арендой — аренда, поиск или создание, запись id в строку агента, и только потом снятие аренды", async () => {
  const order = [];
  const { service, claude, deps, ctx } = syncSetup({
    servicePatch: {
      ai_agent_runtime_environment_claim_v1: () => { order.push("claim"); return { data: { status: "claimed", claimToken: CLAIM_TOKEN } }; },
      ai_agent_runtime_environment_release_v1: () => { order.push("release"); return { data: { released: true } }; },
      ai_agent_runtime_sync_record_v1: (args) => { if (args.p_result.environmentId && args.p_result.status === "pending") order.push("record_environment"); return { data: { ok: true } }; },
    },
    routes: { "POST /v1/environments": () => { order.push("create"); return { id: "env_new" }; } },
  });
  const result = await syncAiAgent(ctx, { key: "director", requestId: REQ_ID }, deps);
  assert.equal(result.ok, true);
  assert.equal(result.created.environment, true);
  assert.deepEqual(order, ["claim", "create", "record_environment", "release"], "id записан в БД до снятия аренды");
  assert.deepEqual(service.called("ai_agent_runtime_environment_claim_v1")[0].args, { p_organization_id: ORG, p_key: "director" });
  assert.deepEqual(service.called("ai_agent_runtime_environment_release_v1")[0].args, { p_organization_id: ORG, p_claim_token: CLAIM_TOKEN });
  assert.equal(claude.callsFor("GET", "/v1/environments").length, 1);
});

test("sync: среда уже записана у другого агента (known) — Claude не опрашивается и среда не создаётся, аренды нет", async () => {
  const { service, claude, deps, ctx } = syncSetup({
    servicePatch: {
      ai_agent_runtime_environment_claim_v1: () => ({ data: { status: "known", environmentId: "env_shared" } }),
      ai_agent_runtime_environment_release_v1: () => ({ data: { released: true } }),
    },
  });
  const result = await syncAiAgent(ctx, { key: "director", requestId: REQ_ID }, deps);
  assert.equal(result.ok, true);
  assert.equal(result.created.environment, false);
  assert.equal(claude.callsFor("GET", "/v1/environments").length + claude.callsFor("POST", "/v1/environments").length, 0);
  assert.equal(service.called("ai_agent_runtime_environment_release_v1").length, 0);
  const written = records(service);
  assert.equal(written[1].environmentId, "env_shared");
  assert.equal(written.at(-1).environmentId, "env_shared");
  assert.equal(claude.callsFor("POST", "/v1/deployments")[0].body.environment_id, "env_shared");
});

test("sync: аренда занята — ждёт и берёт среду, записанную держателем; дольше предела — conflict и статус error", async () => {
  let polls = 0;
  const sleeps = [];
  const waits = syncSetup({
    servicePatch: {
      ai_agent_runtime_environment_claim_v1: () => {
        polls += 1;
        return { data: polls < 4 ? { status: "busy", retryAfterSeconds: 2 } : { status: "known", environmentId: "env_by_holder" } };
      },
    },
  });
  waits.deps.sleep = async (ms) => { sleeps.push(ms); };
  const ok = await syncAiAgent(waits.ctx, { key: "director", requestId: REQ_ID }, waits.deps);
  assert.equal(ok.ok, true);
  assert.deepEqual(sleeps, [2000, 2000, 2000]);
  assert.equal(waits.claude.callsFor("POST", "/v1/environments").length, 0, "пока ждали, второй среды не создано");

  let tries = 0;
  const stuck = syncSetup({
    servicePatch: { ai_agent_runtime_environment_claim_v1: () => { tries += 1; return { data: { status: "busy", retryAfterSeconds: 30 } }; } },
  });
  stuck.deps.sleep = async (ms) => { assert.ok(ms <= 5000, "пауза ограничена"); };
  const conflict = await syncAiAgent(stuck.ctx, { key: "director", requestId: REQ_ID }, stuck.deps);
  assert.deepEqual([conflict.ok, conflict.code], [false, "conflict"]);
  assert.match(conflict.message, /Среду Claude сейчас создаёт другая синхронизация/u);
  assert.equal(tries, 30);
  assert.equal(stuck.claude.callsFor("POST", "/v1/environments").length, 0);
  assert.equal(stuck.claude.callsFor("POST", "/v1/vaults").length, 0, "дальше среды синхронизация не идёт");
  const last = records(stuck.service).at(-1);
  assert.equal(last.status, "error");
  assert.match(last.error, /Среду Claude сейчас создаёт/u);
});

test("sync: аренда снимается и при сбое создания среды; без миграции 318 (PGRST202) — прежний путь без аренды", async () => {
  const failing = syncSetup({
    servicePatch: {
      ai_agent_runtime_environment_claim_v1: () => ({ data: { status: "claimed", claimToken: CLAIM_TOKEN } }),
      ai_agent_runtime_environment_release_v1: () => ({ data: { released: true } }),
    },
    routes: { "POST /v1/environments": claudeError(500, "api_error", "env is down") },
  });
  const failed = await syncAiAgent(failing.ctx, { key: "director", requestId: REQ_ID }, failing.deps);
  assert.deepEqual([failed.ok, failed.code], [false, "anthropic_error"]);
  assert.equal(failing.service.called("ai_agent_runtime_environment_release_v1").length, 1, "аренда снята в finally");
  assert.equal(records(failing.service).at(-1).status, "error");

  const old = syncSetup();
  const fine = await syncAiAgent(old.ctx, { key: "director", requestId: REQ_ID }, old.deps);
  assert.equal(fine.ok, true);
  assert.equal(fine.created.environment, true);
  assert.equal(old.service.called("ai_agent_runtime_environment_claim_v1").length, 1, "аренду пробовали, функции в базе нет");
  assert.equal(old.service.called("ai_agent_runtime_environment_release_v1").length, 0);
  assert.equal(old.claude.callsFor("POST", "/v1/environments").length, 1);

  const broken = syncSetup({ servicePatch: { ai_agent_runtime_environment_claim_v1: () => ({ error: { code: "XX000", message: "boom" } }) } });
  const unavailable = await syncAiAgent(broken.ctx, { key: "director", requestId: REQ_ID }, broken.deps);
  assert.deepEqual([unavailable.ok, unavailable.code], [false, "unavailable"]);
  assert.equal(broken.claude.callsFor("POST", "/v1/environments").length, 0, "при другой ошибке аренды среду не создаём");
});

test("sync: среда создана, но id не записан в БД — синхронизация падает (иначе следующий создал бы вторую среду), аренда снята", async () => {
  const { service, deps, ctx } = syncSetup({
    servicePatch: {
      ai_agent_runtime_environment_claim_v1: () => ({ data: { status: "claimed", claimToken: CLAIM_TOKEN } }),
      ai_agent_runtime_environment_release_v1: () => ({ data: { released: true } }),
      ai_agent_runtime_sync_record_v1: (args) => (args.p_result.environmentId && args.p_result.status === "pending"
        ? { error: { code: "XX000", message: "write failed" } } : { data: { ok: true } }),
    },
  });
  const result = await syncAiAgent(ctx, { key: "director", requestId: REQ_ID }, deps);
  assert.deepEqual([result.ok, result.code], [false, "unavailable"]);
  assert.equal(service.called("ai_agent_runtime_environment_release_v1").length, 1);
});

test("sync: два агента синхронизируются одновременно — среда создаётся один раз, оба получают её id", async () => {
  // Подставная аренда ведёт себя как таблица в БД: known — если у какого-то агента среда записана, busy — пока аренда у другого.
  const recorded = new Map();
  let held = null;
  const createdBodies = [];
  const configs = {
    director: { ...FRESH_CONFIG },
    sales: { ...FRESH_CONFIG, key: "sales", title: "Продажи (Closer)", scheduleCron: null, enabled: true },
  };
  const service = fakeRpc({
    ai_agent_runtime_get_v1: (args) => ({ data: configs[args.p_key] }),
    ai_agent_runtime_sync_record_v1: (args) => {
      if (args.p_result.environmentId) recorded.set(args.p_key, args.p_result.environmentId);
      return { data: { ok: true } };
    },
    ai_agent_runtime_token_set_v1: () => ({ data: { tokenFingerprint: "abcdef012345" } }),
    ai_agent_runtime_environment_claim_v1: (args) => {
      const known = [...recorded.values()][0];
      if (known) return { data: { status: "known", environmentId: known } };
      if (held) return { data: { status: "busy", retryAfterSeconds: 1 } };
      held = `${args.p_key}-lease`;
      return { data: { status: "claimed", claimToken: CLAIM_TOKEN } };
    },
    ai_agent_runtime_environment_release_v1: () => { held = null; return { data: { released: true } }; },
  });
  let listed = [];
  const claude = fakeClaude({
    "GET /v1/environments": async () => { await new Promise((resolve) => setImmediate(resolve)); return { data: listed }; },
    "POST /v1/environments": async (call) => {
      await new Promise((resolve) => setImmediate(resolve));
      createdBodies.push(call.body);
      listed = [{ id: "env_only_one", name: call.body.name }];
      return { id: "env_only_one" };
    },
    "GET /v1/vaults": { data: [] },
    "POST /v1/vaults": (call) => ({ id: `vlt_${call.body.metadata.evo_agent_key}` }),
    "POST /v1/vaults/:v/credentials": { id: "vcrd_new" },
    "GET /v1/agents": { data: [] },
    "POST /v1/agents": (call) => ({ id: `agent_${call.body.metadata.evo_agent_key}`, version: 1 }),
    "POST /v1/deployments": { id: "depl_new", status: "active" },
  });
  const { deps } = runtimeDeps({ claude, service });
  deps.sleep = async () => { await new Promise((resolve) => setImmediate(resolve)); };
  const ctx = { staffClient: fakeRpc().client, actor: actor() };
  const [a, b] = await Promise.all([
    syncAiAgent(ctx, { key: "director", requestId: REQ_ID }, deps),
    syncAiAgent(ctx, { key: "sales", requestId: REQ_ID }, deps),
  ]);
  assert.deepEqual([a.ok, b.ok], [true, true]);
  assert.equal(createdBodies.length, 1, "создана ровно одна среда");
  assert.equal(claude.callsFor("POST", "/v1/environments").length, 1);
  assert.deepEqual([recorded.get("director"), recorded.get("sales")], ["env_only_one", "env_only_one"]);
  assert.equal(a.created.environment !== b.created.environment, true, "создала одна из двух синхронизаций");
  assert.equal(claude.callsFor("POST", "/v1/vaults").length, 2, "хранилище у каждого агента своё");
  const environmentsUsed = claude.callsFor("POST", "/v1/agents").length;
  assert.equal(environmentsUsed, 2);
});

/* ------------------------------------------------------------------ запуски */

const AUTH = {
  agentKey: "director", title: "Директор / Аналитик", enabled: true, autoSend: false, model: "claude-sonnet-5-5", runBudgetUsd: 5,
  membershipId: STAFF_ID, claude: { agentId: "agent_1", agentVersion: 2, environmentId: "env_1", vaultId: "vlt_1" },
};

function runRow(overrides = {}) {
  return {
    id: RUN_ID, agentKey: "director", status: "running", triggerKind: "command", startedAt: t(0), endedAt: null, durationSeconds: null,
    promptPreview: "Покажи настройки", summary: null, errorCode: null, errorMessage: null, model: "claude-sonnet-5-5", agentVersion: 2,
    sessionId: "sesn_1", inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costCents: 0, sendAuthority: false,
    startedByName: "Сотрудник", startedByMembershipId: STAFF_ID, actionsCount: 0, draftsCount: 0, ...overrides,
  };
}

function runSetup({ staff = {}, service = {}, routes = {}, noKey = false } = {}) {
  const staffRpc = fakeRpc({
    ai_agents_run_authorize_v1: () => ({ data: AUTH }),
    ai_agents_run_get_v1: () => ({ data: { run: runRow(), actions: [], drafts: [] } }),
    ...staff,
  });
  const serviceRpc = fakeRpc({
    ai_agent_runtime_run_reserve_v1: () => ({ data: { reserved: true, runId: RUN_ID } }),
    ai_agent_runtime_run_update_v1: () => ({ data: { ok: true } }),
    ...service,
  });
  const claude = fakeClaude({
    "POST /v1/sessions": { id: "sesn_1", status: "running" },
    ...routes,
  });
  const { deps, logs } = runtimeDeps({ claude, service: serviceRpc, noKey });
  return { staffRpc, serviceRpc, claude, deps, logs, ctx: { staffClient: staffRpc.client, actor: actor({ membershipId: STAFF_ID, systemRole: "staff" }) } };
}

test("поручение: право → резерв → сессия с первым сообщением и потолком → запись running", async () => {
  const { staffRpc, serviceRpc, claude, deps, ctx } = runSetup();
  const result = await startAiAgentRun(ctx, { key: "director", text: "Покажи свои настройки", sendAuthority: false, requestId: REQ_ID }, deps);
  assert.deepEqual(result, { ok: true, runId: RUN_ID });

  assert.deepEqual(staffRpc.called("ai_agents_run_authorize_v1")[0].args, { p_organization_id: ORG, p_key: "director", p_send_authority: false });
  const reserve = serviceRpc.called("ai_agent_runtime_run_reserve_v1")[0].args;
  assert.deepEqual(
    [reserve.p_trigger_kind, reserve.p_dedupe_key, reserve.p_started_by_membership_id, reserve.p_send_authority_sha256, reserve.p_model, reserve.p_agent_version],
    ["command", `cmd:${REQ_ID}`, STAFF_ID, null, "claude-sonnet-5-5", 2],
  );
  assert.equal(reserve.p_prompt_preview, "Покажи свои настройки");

  const body = claude.callsFor("POST", "/v1/sessions")[0].body;
  assert.deepEqual(body.agent, { type: "agent", id: "agent_1", version: 2 });
  assert.equal(body.environment_id, "env_1");
  assert.deepEqual(body.vault_ids, ["vlt_1"]);
  assert.match(body.title, /^Директор \/ Аналитик · Покажи свои настройки$/u);
  assert.deepEqual(body.budget, { type: "limit", max_list_cost: { amount: "500", currency: "USD" } });
  assert.deepEqual(body.initial_events, [{ type: "user.message", content: [{ type: "text", text: "Покажи свои настройки" }] }]);
  assert.deepEqual(serviceRpc.called("ai_agent_runtime_run_update_v1")[0].args.p_patch, { sessionId: "sesn_1", status: "running" });
});

test("поручение с правом отправки: код в записке агенту, в БД только его SHA-256", async () => {
  const { serviceRpc, claude, deps, logs, ctx } = runSetup();
  const result = await startAiAgentRun(ctx, { key: "director", text: "Ответь клиенту на WhatsApp", sendAuthority: true, requestId: REQ_ID }, deps);
  assert.equal(result.ok, true);
  const text = claude.callsFor("POST", "/v1/sessions")[0].body.initial_events[0].content[0].text;
  const match = /^Ответь клиенту на WhatsApp\n\n\[\[evo-send-authority:([A-Z2-7]{20})\]\] Staff granted immediate-send authority/u.exec(text);
  assert.ok(match, text);
  assert.match(text, new RegExp(`authority_code="${match[1]}"`, "u"));
  const reserve = serviceRpc.called("ai_agent_runtime_run_reserve_v1")[0].args;
  assert.equal(reserve.p_send_authority_sha256, sha256(match[1]));
  assert.ok(!reserve.p_prompt_preview.includes(match[1]), "в превью нет кода");
  assert.ok(!JSON.stringify([serviceRpc.calls, logs]).includes(match[1]), "код не попадает в БД и журнал");
});

test("поручение: повтор по requestId возвращает прежний запуск без второй сессии", async () => {
  const { claude, deps, ctx } = runSetup({ service: {
    ai_agent_runtime_run_reserve_v1: () => ({ data: { reserved: false, reason: "duplicate", existingRunId: RUN_ID } }),
  } });
  assert.deepEqual(await startAiAgentRun(ctx, { key: "director", text: "Привет", sendAuthority: false, requestId: REQ_ID }, deps), { ok: true, runId: RUN_ID });
  assert.equal(claude.callsFor("POST", "/v1/sessions").length, 0);
});

test("поручение: отказы базы и проверки ввода переводятся в коды интерфейса, Claude не вызывается", async () => {
  const cases = [
    [{ code: "55000", message: "agent_disabled" }, "agent_disabled"],
    [{ code: "55000", message: "agent_not_synced" }, "agent_not_synced"],
    [{ code: "55000", message: "run_in_progress" }, "run_in_progress"],
    [{ code: "42501", message: "ai_agent_forbidden" }, "forbidden"],
    [{ code: "XX000", message: "oops" }, "unavailable"],
  ];
  for (const [error, code] of cases) {
    const { claude, deps, ctx } = runSetup({ staff: { ai_agents_run_authorize_v1: () => ({ error }) } });
    const result = await startAiAgentRun(ctx, { key: "director", text: "Привет", sendAuthority: false, requestId: REQ_ID }, deps);
    assert.deepEqual([result.ok, result.code], [false, code], code);
    assert.ok(result.message.length > 5);
    assert.equal(claude.calls.length, 0);
  }
  const base = runSetup();
  const input = { key: "director", sendAuthority: false, requestId: REQ_ID };
  for (const text of ["", "   ", "x".repeat(8_001), "a\u0000b"]) {
    assert.equal((await startAiAgentRun(base.ctx, { ...input, text }, base.deps)).code, "invalid_input");
  }
  assert.equal((await startAiAgentRun(base.ctx, { ...input, key: "nobody", text: "ok" }, base.deps)).code, "invalid_input");
  assert.equal(base.staffRpc.calls.length, 0, "ввод проверен до базы");

  const noKey = runSetup({ noKey: true });
  assert.equal((await startAiAgentRun(noKey.ctx, { ...input, text: "ok" }, noKey.deps)).code, "api_key_missing");
  const previewCtx = { ...base.ctx, actor: actor({ presentationRole: "sales" }) };
  assert.equal((await startAiAgentRun(previewCtx, { ...input, text: "ok" }, base.deps)).code, "preview_read_only");
  const notSynced = runSetup({ staff: { ai_agents_run_authorize_v1: () => ({ data: { ...AUTH, claude: { agentId: null } } }) } });
  assert.equal((await startAiAgentRun(notSynced.ctx, { ...input, text: "ok" }, notSynced.deps)).code, "agent_not_synced");
});

test("поручение: Claude отказал — запуск failed, ответ с кодом; 429 — rate_limited", async () => {
  const broken = runSetup({ routes: { "POST /v1/sessions": claudeError(400, "invalid_request_error", "environment archived") } });
  const failed = await startAiAgentRun(broken.ctx, { key: "director", text: "Привет", sendAuthority: false, requestId: REQ_ID }, broken.deps);
  assert.deepEqual([failed.ok, failed.code], [false, "anthropic_error"]);
  const patch = broken.serviceRpc.called("ai_agent_runtime_run_update_v1")[0].args.p_patch;
  assert.equal(patch.status, "failed");
  assert.equal(patch.errorCode, "anthropic_error");
  assert.match(patch.errorMessage, /environment archived/u);

  const limited = runSetup({ routes: { "POST /v1/sessions": claudeError(429, "rate_limit_error", "too many") } });
  const slow = await startAiAgentRun(limited.ctx, { key: "director", text: "Привет", sendAuthority: false, requestId: REQ_ID }, limited.deps);
  assert.equal(slow.code, "rate_limited");
  assert.equal(limited.claude.callsFor("POST", "/v1/sessions").length, 3, "429 повторяется дважды");
});

test("продолжение разговора: сессия idle получает user.message; running — run_in_progress; лимит — отказ", async () => {
  const idle = runSetup({ routes: {
    "GET /v1/sessions/sesn_1": { id: "sesn_1", status: "idle" },
    "POST /v1/sessions/sesn_1/events": { data: [] },
  }, staff: { ai_agents_run_get_v1: () => ({ data: { run: runRow({ status: "completed" }), actions: [], drafts: [] } }) } });
  assert.deepEqual(await followUpAiAgentRun(idle.ctx, { runId: RUN_ID, text: "А теперь по Китаю", requestId: REQ_ID }, idle.deps), { ok: true });
  const sent = idle.claude.callsFor("POST", "/v1/sessions/sesn_1/events")[0];
  assert.equal(sent.queryAll.get("beta"), "true");
  assert.deepEqual(sent.body, { events: [{ type: "user.message", content: [{ type: "text", text: "А теперь по Китаю" }] }] });
  assert.deepEqual(idle.serviceRpc.called("ai_agent_runtime_run_update_v1")[0].args.p_patch, { status: "running", lastReconciledAt: NOW_ISO });
  assert.equal(idle.staffRpc.called("ai_agents_run_authorize_v1")[0].args.p_key, "director");

  const busy = runSetup({ routes: { "GET /v1/sessions/sesn_1": { id: "sesn_1", status: "running" } } });
  const refused = await followUpAiAgentRun(busy.ctx, { runId: RUN_ID, text: "Ещё", requestId: REQ_ID }, busy.deps);
  assert.deepEqual([refused.ok, refused.code], [false, "run_in_progress"]);
  assert.equal(busy.claude.callsFor("POST", "/v1/sessions/sesn_1/events").length, 0);

  const capped = runSetup({ staff: { ai_agents_run_get_v1: () => ({ data: { run: runRow({ status: "budget_reached" }), actions: [], drafts: [] } }) } });
  const stopped = await followUpAiAgentRun(capped.ctx, { runId: RUN_ID, text: "Ещё", requestId: REQ_ID }, capped.deps);
  assert.equal(stopped.ok, false);
  assert.match(stopped.message, /лимиту расхода/u);
  assert.equal(capped.claude.calls.length, 0);

  const denied = runSetup({ staff: { ai_agents_run_get_v1: () => ({ error: { code: "42501", message: "ai_agent_forbidden" } }) } });
  assert.equal((await followUpAiAgentRun(denied.ctx, { runId: RUN_ID, text: "Ещё", requestId: REQ_ID }, denied.deps)).code, "forbidden");
});

test("«Партнёры»: бюджет сессии — из остатка под замком; продолжают только с разрешения базы, сбой возвращает состояние", async () => {
  const admin = (setup) => ({ ...setup.ctx, actor: actor({ membershipId: STAFF_ID, systemRole: "admin" }) });
  const start = runSetup({ service: { ai_agent_runtime_run_reserve_v1: () => ({ data: { reserved: true, runId: RUN_ID, budgetUsd: 0.5 } }) } });
  assert.deepEqual(await startAiAgentRun(admin(start), { key: "b2b", text: "Найди школы", sendAuthority: false, requestId: REQ_ID }, start.deps),
    { ok: true, runId: RUN_ID });
  assert.deepEqual(start.claude.callsFor("POST", "/v1/sessions")[0].body.budget,
    { type: "limit", max_list_cost: { amount: "50", currency: "USD" } });

  const talk = (held, post = { data: [] }) => runSetup({
    staff: { ai_agents_run_get_v1: () => ({ data: { run: runRow({ agentKey: "b2b", status: "completed" }), actions: [], drafts: [] } }) },
    service: { ai_agent_runtime_b2b_follow_up_v1: () => ({ data: held }) },
    routes: { "GET /v1/sessions/sesn_1": { id: "sesn_1", status: "idle" }, "POST /v1/sessions/sesn_1/events": post },
  });
  const say = (setup) => followUpAiAgentRun(admin(setup), { runId: RUN_ID, text: "Ещё", requestId: REQ_ID }, setup.deps);

  const full = talk({ reserved: false, reason: "daily_limit" });
  const refused = await say(full);
  assert.deepEqual([refused.ok, refused.code], [false, "daily_limit"]);
  assert.equal(full.claude.callsFor("POST", "/v1/sessions/sesn_1/events").length, 0, "над лимитом ничего не уходит в Claude");

  const held = talk({ reserved: true, previousStatus: "completed" });
  assert.deepEqual(await say(held), { ok: true });
  assert.deepEqual(held.serviceRpc.called("ai_agent_runtime_b2b_follow_up_v1")[0].args, { p_organization_id: ORG, p_run_id: RUN_ID });

  const broken = talk({ reserved: true, previousStatus: "completed" }, claudeError(400, "invalid_request_error", "boom"));
  assert.equal((await say(broken)).ok, false);
  assert.deepEqual(broken.serviceRpc.called("ai_agent_runtime_run_update_v1").at(-1).args.p_patch, { status: "completed" });

  const lost = talk({ reserved: true, previousStatus: "completed" }, claudeError(500, "api_error", "boom"));
  assert.equal((await say(lost)).ok, false);
  assert.equal(lost.serviceRpc.called("ai_agent_runtime_run_update_v1").length, 0,
    "после 5xx сообщение могло дойти: запуск не считается законченным");
});

test("продолжение разговора: пока идёт запуск по событию, база отказывает; разрешённый при отказе Claude возвращается", async () => {
  const talk = (allowed, post = { data: [] }) => runSetup({
    staff: { ai_agents_run_get_v1: () => ({ data: { run: runRow({ status: "completed" }), actions: [], drafts: [] } }) },
    service: { ai_agent_runtime_run_follow_up_v1: () => ({ data: allowed }) },
    routes: { "GET /v1/sessions/sesn_1": { id: "sesn_1", status: "idle" }, "POST /v1/sessions/sesn_1/events": post },
  });
  const say = (setup) => followUpAiAgentRun(setup.ctx, { runId: RUN_ID, text: "Ещё", requestId: REQ_ID }, setup.deps);
  const sent = (setup) => setup.claude.callsFor("POST", "/v1/sessions/sesn_1/events").length;
  const updates = (setup) => setup.serviceRpc.called("ai_agent_runtime_run_update_v1").map((call) => call.args.p_patch.status);

  const waiting = talk({ allowed: false, reason: "run_in_progress" });
  const refused = await say(waiting);
  assert.deepEqual([refused.ok, refused.code], [false, "run_in_progress"]);
  assert.equal(sent(waiting), 0, "в Claude ничего не уходит");
  assert.deepEqual(waiting.serviceRpc.called("ai_agent_runtime_run_follow_up_v1")[0].args, { p_organization_id: ORG, p_run_id: RUN_ID });

  const free = talk({ allowed: true, previousStatus: "completed" });
  assert.deepEqual(await say(free), { ok: true });
  assert.equal(sent(free), 1);

  const broken = talk({ allowed: true, previousStatus: "completed" }, claudeError(400, "invalid_request_error", "boom"));
  assert.equal((await say(broken)).ok, false);
  assert.deepEqual(updates(broken), ["completed"]);

  const lost = talk({ allowed: true, previousStatus: "completed" }, claudeError(500, "api_error", "boom"));
  assert.equal((await say(lost)).ok, false);
  assert.deepEqual(updates(lost), [], "после 5xx сообщение могло дойти: запуск остаётся открытым");
});

/** Открытый чат: сессия помнит правила на момент создания и присланные позже; в CRM лежит `saved`. */
const withBans = (rules) => effectiveAiAgentInstructions("director", rules);
function talkWithRules({ started = withBans("Старые правила."), saved, sent = null, post = { data: [] }, rulesRead } = {}) {
  const setup = runSetup({
    staff: { ai_agents_run_get_v1: () => ({ data: { run: runRow({ status: "completed" }), actions: [], drafts: [] } }) },
    service: { ai_agent_runtime_get_v1: rulesRead ?? (() => ({ data: { instructionsOverride: saved } })) },
    routes: {
      "GET /v1/sessions/sesn_1": { id: "sesn_1", status: "idle", agent: { system: started } },
      "GET /v1/sessions/sesn_1/events": { data: sent ? [sent] : [], next_page: null },
      "POST /v1/sessions/sesn_1/events": post,
    },
  });
  return {
    ...setup,
    say: (text = "Ещё вопрос") => followUpAiAgentRun(setup.ctx, { runId: RUN_ID, text, requestId: REQ_ID }, setup.deps),
    posted: () => setup.claude.callsFor("POST", "/v1/sessions/sesn_1/events").map((call) => call.body.events),
  };
}

test("правила поправили посреди разговора: новая редакция уходит вместе со следующим сообщением, один раз и без правил в журнале", async () => {
  const first = talkWithRules({ saved: "Новые правила." });
  assert.deepEqual(await first.say(), { ok: true });
  const [events] = first.posted();
  assert.deepEqual(events.map((event) => event.type), ["user.message", "system.message"], "system.message — последним, сразу после сообщения");
  const update = events[1];
  assert.ok(update.content[0].text.endsWith(withBans("Новые правила.")), "новые правила приходят вместе с общими запретами");
  const listed = first.claude.callsFor("GET", "/v1/sessions/sesn_1/events")[0].queryAll;
  assert.deepEqual([listed.getAll("types[]"), listed.get("order"), listed.get("limit")], [["system.message"], "desc", "1"]);
  assert.ok(!JSON.stringify(first.logs).includes("Новые правила"), "текст правил в журнал не попадает");

  const again = talkWithRules({ saved: "Новые правила.", sent: update });
  assert.deepEqual(await again.say(), { ok: true });
  assert.deepEqual(again.posted()[0].map((event) => event.type), ["user.message"], "сессия уже получила эту редакцию");

  // Вернули прежний текст — действующей всё ещё числится присланная редакция, прежнюю надо прислать заново.
  const back = talkWithRules({ saved: "Старые правила.", sent: update });
  assert.deepEqual(await back.say(), { ok: true });
  assert.ok(back.posted()[0][1].content[0].text.endsWith(withBans("Старые правила.")));
});

test("правила не менялись — только сообщение; CRM не прочитала правила — не отправляем; Claude не принял новые — чат не идёт по старым", async () => {
  const same = talkWithRules({ started: `${withBans("Правила.\nВторая строка.")}\n`, saved: "Правила.\r\nВторая строка." });
  assert.deepEqual(await same.say(), { ok: true });
  assert.deepEqual(same.posted()[0].map((event) => event.type), ["user.message"], "разница в переносах и хвосте — не правка");

  const blind = talkWithRules({ rulesRead: () => ({ error: { code: "XX000", message: "oops" } }) });
  const unread = await blind.say();
  assert.deepEqual([unread.ok, unread.code], [false, "unavailable"]);
  assert.equal(blind.posted().length, 0);

  const rejected = talkWithRules({ saved: "Новые правила.", post: claudeError(400, "invalid_request_error", "system.message is not accepted") });
  const refused = await rejected.say();
  assert.deepEqual([refused.ok, refused.code], [false, "rules_rejected"]);
  assert.equal(rejected.serviceRpc.called("ai_agent_runtime_run_update_v1").length, 0, "запуск не помечен работающим");

  // Чат, начатый до общих запретов, получает их со следующим сообщением, даже когда свои правила не менялись.
  const early = talkWithRules({ started: "Старые правила.", saved: "Старые правила." });
  assert.deepEqual(await early.say(), { ok: true });
  assert.ok(early.posted()[0][1].content[0].text.includes(AI_AGENT_PROHIBITIONS));

  // Тот же 400 без новых правил — обычная ошибка Claude.
  const plain = talkWithRules({ saved: "Старые правила.", post: claudeError(400, "invalid_request_error", "bad") });
  assert.equal((await plain.say()).code, "anthropic_error");
});

test("остановка: user.interrupt уходит в сессию запуска", async () => {
  const { claude, deps, ctx } = runSetup({ routes: { "POST /v1/sessions/sesn_1/events": { data: [] } } });
  assert.deepEqual(await interruptAiAgentRun(ctx, { runId: RUN_ID }, deps), { ok: true });
  assert.deepEqual(claude.callsFor("POST", "/v1/sessions/sesn_1/events")[0].body, { events: [{ type: "user.interrupt" }] });
  const missing = runSetup({ staff: { ai_agents_run_get_v1: () => ({ error: { code: "P0002", message: "ai_agent_not_found" } }) } });
  assert.deepEqual((await interruptAiAgentRun(missing.ctx, { runId: RUN_ID }, missing.deps)).code, "not_found");
});

/* -------------------------------------------------------------------- опрос */

const SAMPLE_EVENTS = [
  { type: "user.message", id: "e1", processed_at: t(1), content: [{ type: "text", text: "Покажи настройки" }] },
  { type: "session.status_running", id: "e2", processed_at: t(2) },
  { type: "agent.mcp_tool_use", id: "e3", processed_at: t(3), name: "get_my_settings", mcp_server_name: "evo_crm", input: {} },
  { type: "agent.mcp_tool_result", id: "e4", processed_at: t(4), mcp_tool_use_id: "e3", is_error: false, content: [{ type: "text", text: "{\"enabled\":true}" }] },
  { type: "agent.message", id: "e5", processed_at: t(5), content: [{ type: "text", text: "Агент включён, Авто выключен." }] },
  { type: "session.status_idle", id: "e6", processed_at: t(6), stop_reason: { type: "end_turn" } },
];
const SESSION_DONE = {
  id: "sesn_1", status: "idle",
  usage: { input_tokens: 1500, output_tokens: 320, cache_read_input_tokens: 900, list_cost: { amount: "42", currency: "USD" }, active_seconds: 18.5 },
};

test("опрос: пачка событий → хроника, окончание запуска пишет статус, расход и сводку; следующий опрос с курсора — конец", async () => {
  const eventsRoute = (call) => {
    const since = call.query["created_at[gte]"];
    return { data: since ? SAMPLE_EVENTS.filter((event) => event.processed_at >= since) : SAMPLE_EVENTS, next_page: null };
  };
  const first = runSetup({ routes: { "GET /v1/sessions/sesn_1/events": eventsRoute, "GET /v1/sessions/sesn_1": SESSION_DONE } });
  const poll = await pollAiAgentRun(first.ctx, { runId: RUN_ID, cursor: null }, first.deps);
  assert.equal(poll.ok, true);
  assert.deepEqual(poll.poll.events.map((event) => event.kind), ["user", "status", "tool_call", "tool_result", "agent", "status"]);
  assert.equal(poll.poll.events[3].tool, "get_my_settings");

  const events = first.claude.callsFor("GET", "/v1/sessions/sesn_1/events")[0];
  assert.deepEqual([events.query.order, events.query.limit, events.query["created_at[gte]"]], ["asc", "100", undefined]);

  const patch = first.serviceRpc.called("ai_agent_runtime_run_update_v1")[0].args.p_patch;
  assert.deepEqual(
    [patch.status, patch.endedAt, patch.inputTokens, patch.outputTokens, patch.cacheReadTokens, patch.costCents, patch.activeSeconds, patch.summary, patch.eventCount],
    ["completed", NOW_ISO, 1500, 320, 900, 42, 18.5, "Агент включён, Авто выключен.", 6],
  );
  assert.equal(poll.poll.run.status, "completed");
  assert.equal(poll.poll.run.costCents, 42);
  assert.equal(poll.poll.done, false, "в пачке были события — следующий опрос подтвердит конец");
  assert.ok(poll.poll.cursor);

  const second = runSetup({
    routes: { "GET /v1/sessions/sesn_1/events": eventsRoute, "GET /v1/sessions/sesn_1": SESSION_DONE },
    staff: { ai_agents_run_get_v1: () => ({ data: { run: runRow({ status: "completed" }), actions: [], drafts: [] } }) },
  });
  const again = await pollAiAgentRun(second.ctx, { runId: RUN_ID, cursor: poll.poll.cursor }, second.deps);
  assert.equal(again.ok, true);
  assert.deepEqual(again.poll.events, []);
  assert.equal(again.poll.done, true);
  assert.equal(again.poll.cursor, null);
  assert.equal(again.poll.pollAfterMs, 0);
  assert.equal(second.claude.callsFor("GET", "/v1/sessions/sesn_1/events")[0].query["created_at[gte]"], t(6), "опрос идёт с processed_at последнего события");
  assert.equal(second.serviceRpc.called("ai_agent_runtime_run_update_v1").length, 0, "статус не пишется второй раз");
});

test("опрос: пока агент работает — статус не меняется, опрос через 2 с; продолжение разговора возвращает running", async () => {
  const working = [SAMPLE_EVENTS[0], SAMPLE_EVENTS[1], SAMPLE_EVENTS[2]];
  const { serviceRpc, deps, ctx } = runSetup({ routes: { "GET /v1/sessions/sesn_1/events": { data: working, next_page: null } } });
  const result = await pollAiAgentRun(ctx, { runId: RUN_ID, cursor: null }, deps);
  assert.equal(result.ok, true);
  assert.equal(result.poll.done, false);
  assert.equal(result.poll.pollAfterMs, 2000);
  assert.equal(serviceRpc.called("ai_agent_runtime_run_update_v1").length, 0);

  const resumed = runSetup({
    routes: { "GET /v1/sessions/sesn_1/events": { data: [{ type: "session.status_running", id: "e9", processed_at: t(9) }], next_page: null } },
    staff: { ai_agents_run_get_v1: () => ({ data: { run: runRow({ status: "completed" }), actions: [], drafts: [] } }) },
  });
  const next = await pollAiAgentRun(resumed.ctx, { runId: RUN_ID, cursor: null }, resumed.deps);
  assert.deepEqual(resumed.serviceRpc.called("ai_agent_runtime_run_update_v1")[0].args.p_patch, { status: "running" });
  assert.equal(next.poll.run.status, "running");
});

test("длинный остановленный или упавший чат при открытии: середина истории не открывает запуск заново", async () => {
  // 305 событий: первый опрос читает не больше трёх страниц по 100 и не видит конца.
  const at = (index) => new Date(Date.UTC(2026, 9, 22, 9, 0, index)).toISOString();
  const work = [
    { type: "user.message", id: "l0", processed_at: at(0), content: [{ type: "text", text: "Большой вопрос" }] },
    { type: "session.status_running", id: "l1", processed_at: at(1) },
    ...Array.from({ length: 301 }, (_, index) => ({ type: "span.model_request_end", id: `l${index + 2}`, processed_at: at(index + 2) })),
  ];
  const endings = {
    interrupted: [{ type: "user.interrupt" }, { type: "session.status_idle", stop_reason: { type: "end_turn" } }],
    failed: [{ type: "session.error", error: { type: "api_error", message: "boom", retry_status: { type: "exhausted" } } },
      { type: "session.status_idle", stop_reason: { type: "retries_exhausted" } }],
  };
  for (const [status, ending] of Object.entries(endings)) {
    const events = [...work, ...ending.map((event, index) => ({ ...event, id: `end${index}`, processed_at: at(400 + index) }))];
    const { ctx, deps, serviceRpc } = runSetup({
      staff: { ai_agents_run_get_v1: () => ({ data: { run: runRow({ status }), actions: [], drafts: [] } }) },
      routes: {
        "GET /v1/sessions/sesn_1": { ...SESSION_DONE },
        "GET /v1/sessions/sesn_1/events": (call) => {
          const since = call.query["created_at[gte]"];
          const rows = since ? events.filter((event) => event.processed_at >= since) : events;
          const from = Number(call.query.page ?? 0);
          return { data: rows.slice(from, from + 100), next_page: from + 100 < rows.length ? String(from + 100) : null };
        },
      },
    });
    let cursor = null;
    const seen = [];
    for (let step = 0; step < 3; step += 1) {
      const result = await pollAiAgentRun(ctx, { runId: RUN_ID, cursor }, deps);
      assert.equal(result.ok, true);
      seen.push([result.poll.run.status, result.poll.done]);
      cursor = result.poll.cursor;
    }
    assert.deepEqual(seen, [[status, false], [status, false], [status, true]], status);
    assert.equal(serviceRpc.called("ai_agent_runtime_run_update_v1").length, 0, `${status}: в базу ничего не пишется`);
  }
});

test("чат после «Стоп»: пока на новое сообщение нет ответа, опрос не заканчивается; ответ приходит сам", async () => {
  // Строка запуска ведёт себя как в базе после 484: остановленный разговор снова может идти.
  let status = "interrupted";
  let session = "idle";
  const events = [
    { type: "user.message", id: "h1", processed_at: t(1), content: [{ type: "text", text: "Первый вопрос" }] },
    { type: "session.status_running", id: "h2", processed_at: t(2) },
    { type: "user.interrupt", id: "h3", processed_at: t(3) },
    { type: "session.status_idle", id: "h4", processed_at: t(4), stop_reason: { type: "end_turn" } },
  ];
  const { ctx, deps } = runSetup({
    staff: { ai_agents_run_get_v1: () => ({ data: { run: runRow({ status }), actions: [], drafts: [] } }) },
    service: { ai_agent_runtime_run_update_v1: (args) => { status = args.p_patch.status ?? status; return { data: { ok: true } }; } },
    routes: {
      "GET /v1/sessions/sesn_1": () => ({ ...SESSION_DONE, status: session }),
      // Сообщение сотрудника сначала стоит в очереди сессии.
      "POST /v1/sessions/sesn_1/events": (call) => {
        events.push({ ...call.body.events[0], id: "n1", processed_at: null });
        session = "running";
        return { data: [] };
      },
      "GET /v1/sessions/sesn_1/events": (call) => {
        const since = call.query["created_at[gte]"];
        return { data: events.filter((event) => !since || event.processed_at === null || event.processed_at >= since), next_page: null };
      },
    },
  });
  assert.deepEqual(await followUpAiAgentRun(ctx, { runId: RUN_ID, text: "Второй вопрос", requestId: REQ_ID }, deps), { ok: true });

  // Чат открыт заново (курсора нет): в пачке и конец прошлого хода, и новое сообщение.
  const first = await pollAiAgentRun(ctx, { runId: RUN_ID, cursor: null }, deps);
  assert.deepEqual([first.poll.run.status, first.poll.done], ["running", false]);
  // Агент ещё думает: новых событий нет — опрос продолжается.
  const second = await pollAiAgentRun(ctx, { runId: RUN_ID, cursor: first.poll.cursor }, deps);
  assert.deepEqual([second.poll.run.status, second.poll.done], ["running", false]);

  events.at(-1).processed_at = t(10);
  events.push(
    { type: "session.status_running", id: "n2", processed_at: t(11) },
    { type: "agent.message", id: "n3", processed_at: t(12), content: [{ type: "text", text: "Ответ на второй вопрос" }] },
    { type: "session.status_idle", id: "n4", processed_at: t(13), stop_reason: { type: "end_turn" } },
  );
  session = "idle";
  const third = await pollAiAgentRun(ctx, { runId: RUN_ID, cursor: second.poll.cursor }, deps);
  assert.ok(third.poll.events.some((event) => event.kind === "agent" && event.text === "Ответ на второй вопрос"));
  assert.equal(third.poll.run.status, "completed");
  const last = await pollAiAgentRun(ctx, { runId: RUN_ID, cursor: third.poll.cursor }, deps);
  assert.equal(last.poll.done, true);
});

test("ход упал, а сообщение так и осталось в очереди: чат не «думает» вечно — ошибка и конец опроса", async () => {
  let status = "running";
  const events = [
    { type: "user.message", id: "q1", processed_at: null, content: [{ type: "text", text: "Вопрос" }] },
    { type: "session.error", id: "q2", processed_at: t(2), error: { type: "billing_error", retry_status: { type: "exhausted" } } },
    { type: "session.status_idle", id: "q3", processed_at: t(3), stop_reason: { type: "retries_exhausted" } },
  ];
  const { ctx, deps, serviceRpc } = runSetup({
    staff: { ai_agents_run_get_v1: () => ({ data: { run: runRow({ status }), actions: [], drafts: [] } }) },
    service: { ai_agent_runtime_run_update_v1: (args) => { status = args.p_patch.status ?? status; return { data: { ok: true } }; } },
    routes: {
      "GET /v1/sessions/sesn_1": SESSION_DONE,
      // Очередь Claude отдаёт на каждом опросе, какой бы ни был курсор.
      "GET /v1/sessions/sesn_1/events": (call) => {
        const since = call.query["created_at[gte]"];
        return { data: events.filter((event) => !since || event.processed_at === null || event.processed_at >= since), next_page: null };
      },
    },
  });
  const first = await pollAiAgentRun(ctx, { runId: RUN_ID, cursor: null }, deps);
  assert.deepEqual([first.poll.run.status, first.poll.done], ["failed", false]);
  const second = await pollAiAgentRun(ctx, { runId: RUN_ID, cursor: first.poll.cursor }, deps);
  assert.deepEqual([second.poll.run.status, second.poll.done], ["failed", true]);
  assert.deepEqual(serviceRpc.called("ai_agent_runtime_run_update_v1").map((call) => call.args.p_patch.status), ["failed"]);
});

test("обход записал «готово» следом за новым сообщением: пока сессия работает, опрос не заканчивается", async () => {
  let session = { ...SESSION_DONE, status: "running" };
  const { ctx, deps, serviceRpc } = runSetup({
    staff: { ai_agents_run_get_v1: () => ({ data: { run: runRow({ status: "completed" }), actions: [], drafts: [] } }) },
    routes: {
      "GET /v1/sessions/sesn_1": () => session,
      "GET /v1/sessions/sesn_1/events": { data: [], next_page: null },
    },
  });
  const cursor = Buffer.from(JSON.stringify({ t: t(5), ids: [], u: {}, n: 3 })).toString("base64url");
  const waiting = await pollAiAgentRun(ctx, { runId: RUN_ID, cursor }, deps);
  assert.deepEqual([waiting.poll.run.status, waiting.poll.done, waiting.poll.pollAfterMs], ["running", false, 2000]);
  // Сразу после idle статус сессии может запаздывать: в базу «running» не пишется.
  assert.equal(serviceRpc.called("ai_agent_runtime_run_update_v1").length, 0);
  session = claudeError(503, "overloaded_error", "later");
  assert.equal((await pollAiAgentRun(ctx, { runId: RUN_ID, cursor }, deps)).poll.done, false, "не знаем — спросим ещё раз");
  session = SESSION_DONE;
  const over = await pollAiAgentRun(ctx, { runId: RUN_ID, cursor }, deps);
  assert.deepEqual([over.poll.run.status, over.poll.done], ["completed", true]);
});

test("опрос: лимит расхода и остановка сотрудником ставят свои статусы; обрыв сессии — failed", async () => {
  const cases = [
    [[{ type: "session.status_idle", id: "z1", processed_at: t(7), stop_reason: { type: "budget_reached" } }], "budget_reached"],
    [[{ type: "user.interrupt", id: "z0", processed_at: t(6) }, { type: "session.status_idle", id: "z1", processed_at: t(7), stop_reason: { type: "end_turn" } }], "interrupted"],
    [[{ type: "session.status_terminated", id: "z1", processed_at: t(7) }], "failed"],
    [[{ type: "session.status_idle", id: "z1", processed_at: t(7), stop_reason: { type: "requires_action" } }], "needs_attention"],
  ];
  for (const [events, status] of cases) {
    const { serviceRpc, deps, ctx } = runSetup({ routes: { "GET /v1/sessions/sesn_1/events": { data: events, next_page: null }, "GET /v1/sessions/sesn_1": SESSION_DONE } });
    await pollAiAgentRun(ctx, { runId: RUN_ID, cursor: null }, deps);
    assert.equal(serviceRpc.called("ai_agent_runtime_run_update_v1")[0].args.p_patch.status, status, status);
  }
});

test("опрос: Claude недоступен — не ошибка запуска: прежний статус, пустая пачка, курсор не сдвинут", async () => {
  const cursor = "eyJ0IjoiMjAyNi0xMC0yMlQxMDowMDowNC4wMDBaIiwiaWRzIjpbXSwidSI6e30sIm4iOjR9";
  for (const route of [claudeError(503, "overloaded_error", "later"), () => { throw new TypeError("fetch failed"); }]) {
    const { serviceRpc, deps, ctx } = runSetup({ routes: { "GET /v1/sessions/sesn_1/events": route } });
    const result = await pollAiAgentRun(ctx, { runId: RUN_ID, cursor }, deps);
    assert.equal(result.ok, true);
    assert.deepEqual(result.poll.events, []);
    assert.equal(result.poll.run.status, "running");
    assert.equal(result.poll.cursor, cursor);
    assert.equal(result.poll.done, false);
    assert.equal(serviceRpc.calls.length, 0);
  }
  const noKey = runSetup({ noKey: true });
  assert.equal((await pollAiAgentRun(noKey.ctx, { runId: RUN_ID, cursor: null }, noKey.deps)).ok, true);
});

test("опрос и хроника: чужой или отсутствующий запуск — forbidden / not_found", async () => {
  const forbidden = runSetup({ staff: { ai_agents_run_get_v1: () => ({ error: { code: "42501", message: "ai_agent_forbidden" } }) } });
  assert.deepEqual(await pollAiAgentRun(forbidden.ctx, { runId: RUN_ID, cursor: null }, forbidden.deps), { ok: false, code: "forbidden" });
  const missing = runSetup({ staff: { ai_agents_run_get_v1: () => ({ error: { code: "P0002", message: "ai_agent_not_found" } }) } });
  assert.deepEqual(await pollAiAgentRun(missing.ctx, { runId: RUN_ID, cursor: null }, missing.deps), { ok: false, code: "not_found" });
  assert.deepEqual(await loadAiAgentRunTranscript(missing.ctx, { runId: "not-a-uuid" }, missing.deps), { ok: false, code: "not_found" });
  assert.deepEqual(await pollAiAgentRun(missing.ctx, { runId: "not-a-uuid", cursor: null }, missing.deps), { ok: false, code: "not_found" });
});

test("хроника запуска: до 400 событий, если больше — truncated", async () => {
  const page = (n) => Array.from({ length: 100 }, (_, i) => ({ type: "agent.message", id: `m${n}-${i}`, processed_at: t(1), content: [{ type: "text", text: `m${n}-${i}` }] }));
  const long = runSetup({ routes: { "GET /v1/sessions/sesn_1/events": (call) => {
    const n = call.query.page ? Number(call.query.page) : 1;
    return { data: page(n), next_page: String(n + 1) };
  } } });
  const result = await loadAiAgentRunTranscript(long.ctx, { runId: RUN_ID }, long.deps);
  assert.equal(result.ok, true);
  assert.equal(result.events.length, 400);
  assert.equal(result.truncated, true);
  assert.equal(long.claude.callsFor("GET", "/v1/sessions/sesn_1/events").length, 4);

  const short = runSetup({ routes: { "GET /v1/sessions/sesn_1/events": { data: SAMPLE_EVENTS, next_page: null } } });
  const whole = await loadAiAgentRunTranscript(short.ctx, { runId: RUN_ID }, short.deps);
  assert.deepEqual([whole.ok, whole.events.length, whole.truncated], [true, 6, false]);
  const unavailable = runSetup({ routes: { "GET /v1/sessions/sesn_1/events": claudeError(500, "api_error", "x") } });
  assert.deepEqual(await loadAiAgentRunTranscript(unavailable.ctx, { runId: RUN_ID }, unavailable.deps), { ok: false, code: "unavailable" });
});

/* ------------------------------------------------------------------- сверка */

const RUN_A = "aaaaaaaa-0000-4000-8000-000000000001";
const RUN_B = "aaaaaaaa-0000-4000-8000-000000000002";
const RUN_C = "aaaaaaaa-0000-4000-8000-000000000003";

test("сверка: закрывает зависшие запуски по состоянию сессии, подтягивает запуски по расписанию, не чаще раза в 60 с", async () => {
  resetAiAgentReconcileMemory();
  let clock = NOW;
  const old = new Date(NOW - 10 * 60_000).toISOString();
  const newRuns = [];
  const staff = fakeRpc({
    ai_agents_list_v1: () => ({ data: { agents: [
      { key: "director", model: "claude-sonnet-5-5", sync: { deploymentId: "depl_1", agentVersion: 3 } },
      { key: "sales", model: "claude-sonnet-5-5", sync: { deploymentId: null } },
    ] } }),
  });
  const service = fakeRpc({
    ai_agent_runtime_scheduled_run_upsert_v1: () => ({ data: { runId: RUN_A, created: true } }),
    ai_agent_runtime_run_reserve_v1: (args) => { newRuns.push(args); return { data: { reserved: true, runId: RUN_C } }; },
    ai_agent_runtime_run_update_v1: () => ({ data: { ok: true } }),
    ai_agent_runtime_runs_open_v1: () => ({ data: [
      { runId: RUN_A, agentKey: "director", sessionId: "sesn_a", status: "running", startedAt: old, lastReconciledAt: null },
      { runId: RUN_B, agentKey: "director", sessionId: null, status: "starting", startedAt: old, lastReconciledAt: null },
      { runId: RUN_C, agentKey: "sales", sessionId: "sesn_t", status: "running", startedAt: old, lastReconciledAt: null },
    ] }),
  });
  const claude = fakeClaude({
    "GET /v1/deployment_runs": { data: [
      { id: "drun_1", deployment_id: "depl_1", session_id: "sesn_sched", error: null, created_at: t(1) },
      { id: "drun_2", deployment_id: "depl_1", session_id: null, error: { type: "session_rate_limited_error", message: "rate limited" }, created_at: new Date(NOW - 5 * 60_000).toISOString() },
    ] },
    "GET /v1/sessions/sesn_a": SESSION_DONE,
    "GET /v1/sessions/sesn_t": { id: "sesn_t", status: "terminated", usage: { input_tokens: 5, output_tokens: 1, list_cost: { amount: "3", currency: "USD" } } },
    "GET /v1/sessions/:s/events": (call) => ({
      data: call.queryAll.getAll("types[]").includes("agent.message")
        ? [{ type: "agent.message", id: "m", processed_at: t(5), content: [{ type: "text", text: "Итог недели." }] }]
        : [{ type: "session.status_idle", id: "i", processed_at: t(6), stop_reason: { type: "budget_reached" } }],
      next_page: null,
    }),
  });
  const { deps } = runtimeDeps({ claude, service, now: () => clock });
  const ctx = { staffClient: staff.client, actor: actor() };

  await reconcileAiAgentRuns(ctx, {}, deps);

  // Запуск по расписанию: найден по session_id, ошибка deployment_run — отдельная строка failed.
  const upsert = service.called("ai_agent_runtime_scheduled_run_upsert_v1");
  assert.deepEqual(upsert.map((call) => [call.args.p_key, call.args.p_session_id, call.args.p_started_at, call.args.p_status]), [["director", "sesn_sched", t(1), "running"]]);
  assert.equal(newRuns[0].p_dedupe_key, "drun:drun_2");
  assert.equal(newRuns[0].p_trigger_kind, "schedule");
  assert.equal(newRuns[0].p_agent_version, 3);

  // Закрытие открытых: idle + budget_reached → budget_reached с расходом и сводкой; нет сессии 10 минут → start_lost; terminated → failed.
  const byRun = service.called("ai_agent_runtime_run_update_v1").map((call) => [call.args.p_run_id, call.args.p_patch]);
  const patchFor = (runId) => byRun.filter(([id]) => id === runId).map(([, patch]) => patch);
  assert.equal(patchFor(RUN_A)[0].status, "budget_reached");
  assert.deepEqual([patchFor(RUN_A)[0].costCents, patchFor(RUN_A)[0].summary], [42, "Итог недели."]);
  assert.equal(patchFor(RUN_B)[0].errorCode, "start_lost");
  assert.equal(patchFor(RUN_B)[0].status, "failed");
  const dropped = byRun.find(([id, patch]) => id === RUN_C && patch.errorCode === "terminated");
  assert.ok(dropped, "terminated → failed");
  const failedSchedule = byRun.find(([, patch]) => patch.errorCode === "session_rate_limited_error");
  assert.deepEqual([failedSchedule[1].status, failedSchedule[1].errorMessage], ["failed", "rate limited"]);

  // Не чаще раза в 60 с: повтор сразу — ни одного вызова; через минуту — снова работает.
  const before = service.calls.length + claude.calls.length;
  await reconcileAiAgentRuns(ctx, {}, deps);
  assert.equal(service.calls.length + claude.calls.length, before);
  clock += 61_000;
  await reconcileAiAgentRuns(ctx, {}, deps);
  assert.ok(service.calls.length + claude.calls.length > before);
});

test("продолжение после упавшего хода: обход, пока сессия не вышла из idle, не пишет «ошибку» поверх", async () => {
  resetAiAgentReconcileMemory();
  // Строка запуска как в базе: обход видит открытыми только starting и running.
  const row = { status: "failed", lastReconciledAt: null };
  const events = [
    { type: "user.message", id: "r1", processed_at: t(1), content: [{ type: "text", text: "Первый вопрос" }] },
    { type: "session.status_running", id: "r2", processed_at: t(2) },
    { type: "session.status_idle", id: "r3", processed_at: t(3), stop_reason: { type: "retries_exhausted" } },
  ];
  const { ctx, deps, serviceRpc } = runSetup({
    staff: {
      ai_agents_list_v1: () => ({ data: { agents: [] } }),
      ai_agents_run_get_v1: () => ({ data: { run: runRow({ status: row.status }), actions: [], drafts: [] } }),
    },
    service: {
      ai_agent_runtime_run_update_v1: (args) => { Object.assign(row, args.p_patch); return { data: { ok: true } }; },
      ai_agent_runtime_runs_open_v1: () => ({ data: ["starting", "running"].includes(row.status)
        ? [{ runId: RUN_ID, agentKey: "director", sessionId: "sesn_1", status: row.status, startedAt: t(0), lastReconciledAt: row.lastReconciledAt }]
        : [] }),
    },
    routes: {
      // Claude принял сообщение, но статус сессии отстаёт: ещё «idle», и последний idle — от упавшего хода.
      "GET /v1/sessions/sesn_1": { ...SESSION_DONE },
      "POST /v1/sessions/sesn_1/events": (call) => { events.push({ ...call.body.events[0], id: "r4", processed_at: null }); return { data: [] }; },
      "GET /v1/sessions/sesn_1/events": (call) => {
        const types = call.queryAll.getAll("types[]");
        if (types.includes("session.status_idle")) return { data: [events[2]], next_page: null };
        if (types.includes("agent.message")) return { data: [], next_page: null };
        const since = call.query["created_at[gte]"];
        return { data: events.filter((event) => !since || event.processed_at === null || event.processed_at >= since), next_page: null };
      },
    },
  });
  // Чат открыт на упавшем запуске, затем сотрудник пишет продолжение.
  const opened = await pollAiAgentRun(ctx, { runId: RUN_ID, cursor: null }, deps);
  assert.deepEqual(await followUpAiAgentRun(ctx, { runId: RUN_ID, text: "Второй вопрос", requestId: REQ_ID }, deps), { ok: true });
  await reconcileAiAgentRuns(ctx, {}, deps);
  assert.ok(serviceRpc.called("ai_agent_runtime_runs_open_v1").length > 0, "обход видел открытый запуск");
  assert.equal(row.status, "running");
  const next = await pollAiAgentRun(ctx, { runId: RUN_ID, cursor: opened.poll.cursor }, deps);
  assert.deepEqual([next.poll.run.status, next.poll.done], ["running", false]);
});

test("сверка: ход с исчерпанными попытками закрывается ошибкой, а не «готово»", async () => {
  resetAiAgentReconcileMemory();
  const service = fakeRpc({
    ai_agent_runtime_runs_open_v1: () => ({ data: [{ runId: RUN_A, agentKey: "director", sessionId: "sesn_a", status: "running", startedAt: t(1), lastReconciledAt: null }] }),
    ai_agent_runtime_run_update_v1: () => ({ data: { ok: true } }),
  });
  const claude = fakeClaude({
    "GET /v1/sessions/sesn_a": SESSION_DONE,
    "GET /v1/sessions/:s/events": (call) => ({
      data: call.queryAll.getAll("types[]").includes("agent.message") ? []
        : [{ type: "session.status_idle", id: "i", processed_at: t(6), stop_reason: { type: "retries_exhausted" } }],
      next_page: null,
    }),
  });
  const { deps } = runtimeDeps({ claude, service, now: () => NOW });
  await reconcileAiAgentRuns({ staffClient: fakeRpc({ ai_agents_list_v1: () => ({ data: { agents: [] } }) }).client, actor: actor() }, {}, deps);
  const patch = service.called("ai_agent_runtime_run_update_v1")[0].args.p_patch;
  assert.deepEqual([patch.status, patch.errorCode], ["failed", "retries_exhausted"]);
});

test("сверка: не бросает при сбоях и без ключа ничего не делает", async () => {
  resetAiAgentReconcileMemory();
  const service = fakeRpc({});
  const claude = fakeClaude({});
  const { deps } = runtimeDeps({ claude, service, noKey: true });
  const ctx = { staffClient: fakeRpc({}).client, actor: actor() };
  assert.equal(await reconcileAiAgentRuns(ctx, { key: "director" }, deps), undefined);
  assert.equal(service.calls.length + claude.calls.length, 0);
  const broken = runtimeDeps({ claude, service }).deps;
  assert.equal(await reconcileAiAgentRuns(ctx, { key: "sales" }, { ...broken, serviceClient: async () => { throw new Error("db down"); } }), undefined);
});

/* ------------------------------------------------------------------ черновики */

const DECISION = { draftId: DRAFT_ID, agentKey: "sales", channel: "portal", status: "approved", text: "Здравствуйте!", conversationId: null, studentCaseId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", approverMembershipId: STAFF_ID };

function draftSetup({ decide, service = {} } = {}) {
  const answer = decide ?? (() => ({ data: DECISION }));
  const staff = fakeRpc({ ai_agents_draft_decide_v1: answer, ai_agents_draft_approve_send_v1: answer });
  const serviceRpc = fakeRpc({
    ai_agent_runtime_portal_send_v1: () => ({ data: { messageId: "m1", sequenceId: 1 } }),
    ai_agent_runtime_draft_mark_v1: () => ({ data: { ok: true } }),
    ...service,
  });
  const claude = fakeClaude({});
  const { deps } = runtimeDeps({ claude, service: serviceRpc });
  return { staff, serviceRpc, deps, ctx: { staffClient: staff.client, actor: actor({ membershipId: STAFF_ID, systemRole: "staff" }) } };
}

const approve = (setup, extras, input = {}) =>
  decideAiAgentDraft(setup.ctx, { draftId: DRAFT_ID, decision: "approve", requestId: REQ_ID, ...input }, setup.deps, extras);

test("черновик: отклонить — только решение базы, ничего не отправляется", async () => {
  const { staff, serviceRpc, deps, ctx } = draftSetup({ decide: () => ({ data: { ...DECISION, status: "discarded" } }) });
  assert.deepEqual(await decideAiAgentDraft(ctx, { draftId: DRAFT_ID, decision: "discard", requestId: REQ_ID }, deps), { ok: true, status: "discarded", failureCode: null });
  assert.deepEqual(staff.called("ai_agents_draft_decide_v1")[0].args, { p_organization_id: ORG, p_draft_id: DRAFT_ID, p_decision: "discard", p_edited_text: null, p_request_id: REQ_ID });
  assert.equal(staff.called("ai_agents_draft_approve_send_v1").length, 0);
  assert.equal(serviceRpc.calls.length, 0);
});

test("черновик: одобрить для кабинета — запись в чат дела от утвердившего, итог sent; пропавшее дело — failed", async () => {
  const sent = draftSetup();
  assert.deepEqual(await approve(sent, {}, { editedText: "Здравствуйте! Поправил текст." }), { ok: true, status: "sent", failureCode: null });
  assert.deepEqual(sent.staff.called("ai_agents_draft_approve_send_v1")[0].args,
    { p_organization_id: ORG, p_draft_id: DRAFT_ID, p_edited_text: "Здравствуйте! Поправил текст.", p_request_id: REQ_ID });
  const call = sent.serviceRpc.called("ai_agent_runtime_portal_send_v1")[0].args;
  assert.deepEqual([call.p_organization_id, call.p_draft_id, call.p_sender_membership_id], [ORG, DRAFT_ID, STAFF_ID]);
  assert.notEqual(call.p_request_id, REQ_ID, "для записи в чат — свой детерминированный id шага");
  assert.equal(call.p_request_id, aiAgentSendStepId(DRAFT_ID, REQ_ID, "portal"));

  const gone = draftSetup({ service: { ai_agent_runtime_portal_send_v1: () => ({ error: { code: "P0002", message: "target_not_found" } }) } });
  assert.deepEqual(await approve(gone), { ok: true, status: "failed", failureCode: "target_not_found" });
  const mark = gone.serviceRpc.called("ai_agent_runtime_draft_mark_v1")[0].args;
  assert.deepEqual([mark.p_status, mark.p_failure_code], ["failed", "target_not_found"]);

  const down = draftSetup({ service: { ai_agent_runtime_portal_send_v1: () => ({ error: { code: "XX000", message: "db" } }) } });
  const result = await approve(down);
  assert.deepEqual([result.ok, result.code], [false, "unavailable"]);
});

const CONVERSATION = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const SEND = { conversationId: CONVERSATION, sourceMessageId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", requestId: "ffffffff-ffff-5fff-8fff-ffffffffffff", text: "Здравствуйте!" };
const WHATSAPP = { ...DECISION, channel: "whatsapp", conversationId: CONVERSATION, studentCaseId: null };
const AUTHORIZED = { ...WHATSAPP, status: "sending", authorized: true, sourceMessageId: SEND.sourceMessageId, sendRequestId: SEND.requestId, sendText: SEND.text };
const delivery = (status, fields = {}) => ({ status, workItemId: null, attemptId: null, messageId: null, ...fields });

test("черновик: одобрить для WhatsApp — разрешённое базой доставляется обычной отправкой и отмечается от утвердившего", async () => {
  const setup = draftSetup({ decide: () => ({ data: AUTHORIZED }) });
  const sends = [];
  const result = await approve(setup, { deliver: async (send) => { sends.push(send); return delivery("sent", { workItemId: "w1", messageId: "m1" }); } });
  assert.deepEqual(result, { ok: true, status: "sent", failureCode: null });
  assert.deepEqual(sends, [SEND], "текст, чат, сообщение клиента и ключ — те, что назвала база");
  assert.deepEqual(setup.serviceRpc.called("ai_agent_runtime_draft_mark_v1").map((call) => call.args), [{
    p_organization_id: ORG, p_draft_id: DRAFT_ID, p_status: "sent", p_failure_code: null, p_sent_by_membership_id: STAFF_ID, p_provider: { messageId: "m1" },
  }]);
  assert.equal(setup.serviceRpc.calls.length, 1, "агентского пути отправки нет");
});

test("черновик WhatsApp: отказ базы — ничего не доставляется и не отмечается, причина приходит из базы", async () => {
  for (const [status, reason] of [["pending", "receive_only"], ["failed", "conversation_moved_on"], ["sent", null]]) {
    const setup = draftSetup({ decide: () => ({ data: { ...WHATSAPP, status, authorized: false, reason } }) });
    let sends = 0;
    assert.deepEqual(await approve(setup, { deliver: async () => { sends += 1; return delivery("sent"); } }), { ok: true, status, failureCode: reason });
    assert.equal(sends, 0, reason);
    assert.equal(setup.serviceRpc.calls.length, 0, reason);
  }
});

test("черновик WhatsApp: честный итог — не ушло, неизвестно или ещё отправляется", async () => {
  for (const [label, outcome, failureCode] of [
    ["WhatsApp отказал", delivery("rejected", { workItemId: "w1" }), "provider_error"],
    ["итог неизвестен", delivery("unknown", { workItemId: "w1" }), "unknown_result"],
    ["оборвалось после разрешения", delivery("unavailable", { workItemId: "w1" }), "unknown_result"],
    ["оборвалось до разрешения", delivery("unavailable"), "not_sent"],
    ["впереди другая отправка", delivery("queued", { workItemId: "w1" }), "not_sent"],
    ["действие чата не приняло", delivery("invalid"), "not_sent"],
  ]) {
    const setup = draftSetup({ decide: () => ({ data: AUTHORIZED }) });
    assert.deepEqual(await approve(setup, { deliver: async () => outcome }), { ok: true, status: "failed", failureCode }, label);
    const mark = setup.serviceRpc.called("ai_agent_runtime_draft_mark_v1")[0].args;
    assert.deepEqual([mark.p_status, mark.p_failure_code, mark.p_sent_by_membership_id, mark.p_provider], ["failed", failureCode, null, null], label);
  }
  const thrown = draftSetup({ decide: () => ({ data: AUTHORIZED }) });
  assert.deepEqual(await approve(thrown, { deliver: async () => { throw new Error("socket"); } }), { ok: true, status: "failed", failureCode: "unknown_result" });
  const busy = draftSetup({ decide: () => ({ data: AUTHORIZED }) });
  assert.deepEqual(await approve(busy, { deliver: async () => delivery("sending", { workItemId: "w1" }) }), { ok: true, status: "sending", failureCode: null });
  assert.equal(busy.serviceRpc.calls.length, 0, "отметит тот запрос, что отправляет");
});

test("черновик: отказы — не на рассмотрении, нет права, просмотр роли, плохой текст", async () => {
  const stale = draftSetup({ decide: () => ({ error: { code: "55000", message: "ai_agent_draft_not_pending" } }) });
  assert.equal((await approve(stale)).code, "not_pending");
  const other = draftSetup({ decide: () => ({ error: { code: "55000", message: "something else" } }) });
  assert.equal((await approve(other)).code, "unavailable", "другой отказ базы не выдаётся за «уже обработано»");
  const denied = draftSetup({ decide: () => ({ error: { code: "42501", message: "ai_agent_forbidden" } }) });
  assert.equal((await approve(denied)).code, "forbidden");
  const base = draftSetup();
  for (const editedText of ["", "   ", "bad\u0000text", "x".repeat(8_001)]) {
    assert.equal((await approve(base, {}, { editedText })).code, "invalid_input");
  }
  assert.equal((await decideAiAgentDraft(base.ctx, { draftId: DRAFT_ID, decision: "discard", editedText: "x", requestId: REQ_ID }, base.deps)).code, "invalid_input");
  assert.equal((await decideAiAgentDraft(base.ctx, { draftId: "bad", decision: "approve", requestId: REQ_ID }, base.deps)).code, "invalid_input");
  assert.equal(base.staff.calls.length, 0);
  const preview = await decideAiAgentDraft({ ...base.ctx, actor: actor({ presentationRole: "sales" }) }, { draftId: DRAFT_ID, decision: "approve", requestId: REQ_ID }, base.deps);
  assert.equal(preview.code, "preview_read_only");
});

/* --------------------------------------------------------- отправка WhatsApp */

const U = (n) => `eeeeeeee-0000-4000-8000-00000000000${n}`;
const TEXT = "Здравствуйте! Подскажем по документам для Китая.";

function authorization(overrides = {}, text = TEXT) {
  return {
    authorized: true, replayed: false, organization_id: ORG, manual_send_authorization_id: U(1), communication_conversation_id: U(2),
    source_message_id: U(3), ai_draft_id: null, final_text: text, final_text_sha256: sha256(text), authorized_by_membership_id: STAFF_ID,
    state: "manual_send_authorized", requested_by_membership_id: STAFF_ID, work_item_id: U(4), work_state: "queued", queue_message_id: 17,
    business_key_sha256: sha256("business-key"), waha_readiness: "ready", waha_readiness_evidence_kind: "provider_observed",
    waha_readiness_fresh: true, waha_readiness_observed_at: NOW_ISO, ...overrides,
  };
}

function waSetup({ probe = "WORKING", authorize = () => ({ data: authorization() }), execute, mark } = {}) {
  const service = fakeRpc({
    ai_agent_runtime_whatsapp_authorize_v1: authorize,
    ai_agent_runtime_draft_mark_v1: mark ?? (() => ({ data: { ok: true } })),
  });
  const executed = [];
  const deps = {
    serviceClient: async () => service.client,
    probe: async () => probe,
    execute: execute ?? (async (_client, input) => { executed.push(input); return { status: "finished", result: { outcome: "succeeded", communicationMessageId: U(5), workItemId: U(4), attemptId: U(6), organizationId: ORG, providerIdentityPrivate: true } }; }),
    sleep: async () => {},
    now: () => NOW,
    log: () => {},
  };
  return { service, deps, executed };
}
const sendInput = { organizationId: ORG, draftId: DRAFT_ID, senderMembershipId: STAFF_ID, requestId: REQ_ID };
const marks = (service) => service.called("ai_agent_runtime_draft_mark_v1").map((call) => call.args);

test("whatsapp: сессия не WORKING — слово пробы уходит в авторизацию (ворота «только чтение» стоят раньше), отправки нет, черновик ведёт база", async () => {
  // Миграция 325 (план Wazzup §6 B.9): база отвечает на авторизацию сама - `whatsapp_unavailable` и возвращает черновик в pending;
  // приложение больше не помечает его само до авторизации. «Сказать нельзя» и негодное слово уходят как UNKNOWN.
  for (const [probe, sent] of [["FAILED", "FAILED"], ["SCAN_QR_CODE", "SCAN_QR_CODE"], [null, "UNKNOWN"], ["bad word!", "UNKNOWN"], ["", "UNKNOWN"]]) {
    const { service, deps, executed } = waSetup({ probe, authorize: () => ({ data: { authorized: false, reason: "whatsapp_unavailable" } }) });
    assert.deepEqual(await sendAiAgentWhatsAppDraft(sendInput, deps), { status: "failed", failureCode: "whatsapp_unavailable" });
    assert.deepEqual(service.called("ai_agent_runtime_whatsapp_authorize_v1").map((call) => call.args.p_provider_status), [sent]);
    assert.equal(executed.length, 0);
    assert.equal(marks(service).length, 0, "состояние черновика ведёт база");
  }
  // Защита: если база всё же авторизовала при несработавшей пробе, в WhatsApp ничего не уходит.
  const { deps, executed } = waSetup({ probe: "FAILED" });
  assert.deepEqual(await sendAiAgentWhatsAppDraft(sendInput, deps), { status: "failed", failureCode: "unavailable" });
  assert.equal(executed.length, 0);
});

test("whatsapp: WhatsApp подключён только на чтение (Wazzup) — база отказывает receive_only, ни claim, ни вызова WAHA, при любом состоянии пробы", async () => {
  for (const probe of ["WORKING", "FAILED", null]) {
    const { service, deps, executed } = waSetup({ probe, authorize: () => ({ data: { authorized: false, reason: "receive_only" } }) });
    assert.deepEqual(await sendAiAgentWhatsAppDraft(sendInput, deps), { status: "failed", failureCode: "receive_only" }, String(probe));
    assert.equal(executed.length, 0, "ни claim, ни вызов провайдера");
    assert.equal(marks(service).length, 0, "черновик остаётся pending по решению базы");
    assert.equal(service.called("ai_agent_runtime_whatsapp_authorize_v1").length, 1);
  }
});

test("whatsapp: отказы базы переводятся в коды; чужие причины — unavailable; отправки нет", async () => {
  for (const [reason, code] of [
    ["whatsapp_unavailable", "whatsapp_unavailable"], ["conversation_moved_on", "conversation_moved_on"], ["conversation_closed", "conversation_closed"],
    ["rate_limited", "rate_limited"], ["staff_active", "staff_active"], ["sender_unavailable", "unavailable"], ["not_approved", "unavailable"],
    ["receive_only", "receive_only"],
  ]) {
    const { service, deps, executed } = waSetup({ authorize: () => ({ data: { authorized: false, reason } }) });
    assert.deepEqual(await sendAiAgentWhatsAppDraft(sendInput, deps), { status: "failed", failureCode: code }, reason);
    assert.equal(executed.length, 0);
    assert.equal(marks(service).length, 0, "состояние черновика ведёт база");
  }
  const rpcDown = waSetup({ authorize: () => ({ error: { code: "XX000", message: "db" } }) });
  assert.deepEqual(await sendAiAgentWhatsAppDraft(sendInput, rpcDown.deps), { status: "failed", failureCode: "unavailable" });
  const clientDown = waSetup();
  assert.deepEqual(await sendAiAgentWhatsAppDraft(sendInput, { ...clientDown.deps, serviceClient: async () => { throw new Error("boom"); } }), { status: "failed", failureCode: "unavailable" });
});

test("whatsapp: успех — claim/finish с детерминированными id, итог sent с отправителем и квитанцией без текста", async () => {
  const { service, deps, executed } = waSetup();
  assert.deepEqual(await sendAiAgentWhatsAppDraft(sendInput, deps), { status: "sent", failureCode: null });
  const authorize = service.called("ai_agent_runtime_whatsapp_authorize_v1")[0].args;
  assert.deepEqual(
    [authorize.p_organization_id, authorize.p_draft_id, authorize.p_sender_membership_id, authorize.p_provider_status],
    [ORG, DRAFT_ID, STAFF_ID, "WORKING"],
  );
  assert.equal(authorize.p_request_id, aiAgentSendStepId(DRAFT_ID, REQ_ID, "authorize"));
  assert.equal(executed.length, 1);
  assert.equal(executed[0].authorization.finalText, TEXT);
  assert.equal(executed[0].authorization.workItemId, U(4));
  assert.equal(executed[0].claimRequestId, aiAgentSendStepId(DRAFT_ID, REQ_ID, "claim"));
  assert.equal(executed[0].completionRequestId, aiAgentSendStepId(DRAFT_ID, REQ_ID, "complete"));
  assert.notEqual(executed[0].claimRequestId, executed[0].completionRequestId);
  const [mark] = marks(service);
  assert.deepEqual([mark.p_status, mark.p_failure_code, mark.p_sent_by_membership_id], ["sent", null, STAFF_ID]);
  assert.deepEqual(mark.p_provider, { messageId: U(5), authorizationId: U(1), workItemId: U(4) });
  assert.ok(!JSON.stringify(mark).includes(TEXT), "текст сообщения в квитанции не хранится");

  // Повтор того же запроса — те же id шагов (claim второй раз работу не возьмёт).
  const again = waSetup();
  await sendAiAgentWhatsAppDraft(sendInput, again.deps);
  assert.equal(again.executed[0].claimRequestId, executed[0].claimRequestId);
});

test("whatsapp: ошибка провайдера, неизвестный итог и сбой во время отправки", async () => {
  const finished = (outcome) => async () => ({ status: "finished", result: { outcome, communicationMessageId: null, workItemId: U(4), attemptId: U(6), organizationId: ORG, providerIdentityPrivate: true } });

  const terminal = waSetup({ execute: finished("terminal_error") });
  assert.deepEqual(await sendAiAgentWhatsAppDraft(sendInput, terminal.deps), { status: "failed", failureCode: "provider_error" });
  assert.deepEqual(marks(terminal.service).map((mark) => [mark.p_status, mark.p_failure_code]), [["failed", "provider_error"]]);

  const unknown = waSetup({ execute: finished("unknown_result") });
  assert.deepEqual(await sendAiAgentWhatsAppDraft(sendInput, unknown.deps), { status: "unknown", failureCode: "unknown_result" });
  assert.deepEqual(marks(unknown.service).map((mark) => [mark.p_status, mark.p_failure_code]), [["failed", "unknown_result"]]);

  const thrown = waSetup({ execute: async () => { throw new Error("finish failed"); } });
  assert.deepEqual(await sendAiAgentWhatsAppDraft(sendInput, thrown.deps), { status: "unknown", failureCode: "unknown_result" });
  assert.deepEqual(marks(thrown.service).map((mark) => [mark.p_status, mark.p_failure_code]), [["failed", "unknown_result"]]);

  // Работу уже взял другой запрос: итог за ним, черновик не трогаем.
  const claimed = waSetup({ execute: async () => ({ status: "not_claimed", workItemId: U(4) }) });
  assert.deepEqual(await sendAiAgentWhatsAppDraft(sendInput, claimed.deps), { status: "unknown", failureCode: "unknown_result" });
  assert.equal(marks(claimed.service).length, 0);

  // Сообщение ушло, а запись итога не удалась — результат всё равно «отправлено».
  const lost = waSetup({ mark: () => ({ error: { code: "XX000", message: "db" } }) });
  assert.deepEqual(await sendAiAgentWhatsAppDraft(sendInput, lost.deps), { status: "sent", failureCode: null });
});

test("whatsapp: ответ базы с чужим текстом, организацией или лишней формой — в WhatsApp ничего не уходит", async () => {
  const bad = [
    authorization({ final_text: "Подменённый текст" }),
    authorization({ organization_id: "ffffffff-0000-4000-8000-000000000000" }),
    authorization({ ai_draft_id: U(9) }),
    authorization({ waha_readiness: "not_ready" }),
    authorization({ requested_by_membership_id: ADMIN_ID }),
    authorization({ work_state: "claimed" }),
    authorization({ queue_message_id: "x" }),
    authorization({}, "я".repeat(4_001)),
    { authorized: true },
    "authorized",
  ];
  for (const data of bad) {
    const { deps, executed } = waSetup({ authorize: () => ({ data }) });
    assert.deepEqual(await sendAiAgentWhatsAppDraft(sendInput, deps), { status: "failed", failureCode: "unavailable" });
    assert.equal(executed.length, 0);
  }
  // Повтор уже начатой отправки: состояние работы любое, текст и хеш по-прежнему сверяются.
  const replay = parseAiAgentWhatsAppAuthorization(authorization({ replayed: true, work_state: "claimed" }), { organizationId: ORG, observedAt: NOW_ISO });
  assert.equal(replay.kind, "authorized");
  assert.equal(replay.replayed, true);
  assert.equal(replay.authorization.workState, "queued");
});

/* ------------------------------------------- аудит 24.10.2026: пункты 1, 2, 3, 5 */

test("пункт 1: web_search и web_fetch выключены поштучно при создании и при обновлении агента, bash и файловые остаются", async () => {
  const fresh = syncSetup();
  await syncAiAgent(fresh.ctx, { key: "director", requestId: REQ_ID }, fresh.deps);
  const created = fresh.claude.callsFor("POST", "/v1/agents")[0].body.tools[0];
  const synced = syncSetup({ config: SYNCED_CONFIG });
  await syncAiAgent(synced.ctx, { key: "director", requestId: REQ_ID }, synced.deps);
  const updated = synced.claude.callsFor("POST", "/v1/agents/agent_old")[0].body.tools[0];
  for (const tool of [created, updated]) {
    assert.equal(tool.type, "agent_toolset_20260401");
    assert.deepEqual(tool.configs, [{ name: "web_search", enabled: false }, { name: "web_fetch", enabled: false }]);
    assert.deepEqual(tool.default_config, { permission_policy: { type: "always_allow" } }, "остальной набор включён без подтверждений");
    assert.ok(!("enabled" in tool.default_config), "набор не выключается целиком: bash и файловые инструменты нужны песочнице");
  }
});

test("«Партнёры (B2B)»: своя среда с открытой сетью и свой набор встроенных инструментов — поиск открыт, bash и запись выключены", async () => {
  const b2b = syncSetup({ config: { ...FRESH_CONFIG, key: "b2b", title: "Партнёры (B2B)", scheduleCron: null, runBudgetUsd: 1.5 } });
  const result = await syncAiAgent(b2b.ctx, { key: "b2b", requestId: REQ_ID }, b2b.deps);
  assert.equal(result.ok, true);
  const environment = b2b.claude.callsFor("POST", "/v1/environments")[0].body;
  assert.equal(environment.name, "evo-crm-agents-b2b", "не общая среда агентов с данными CRM");
  assert.deepEqual(environment.config, { type: "cloud", networking: { type: "unrestricted" } });
  const tools = b2b.claude.callsFor("POST", "/v1/agents")[0].body.tools;
  assert.deepEqual(tools[0].configs, [
    { name: "bash", enabled: false }, { name: "write", enabled: false }, { name: "edit", enabled: false },
    { type: "web_fetch", name: "web_fetch", max_content_tokens: 20_000 },
  ]);
  assert.equal(tools[1].type, "mcp_toolset", "инструменты CRM — как у всех");
});

test("пункт 1: выключенные встроенные инструменты входят в хеш конфигурации («нужна синхронизация» у уже синхронизированных агентов)", async () => {
  const { AI_AGENT_DISABLED_BUILTIN_TOOLS } = await import("../src/lib/ai-agents/contract.ts");
  const input = {
    key: "director", title: "Директор / Аналитик", model: "claude-sonnet-5-5", instructionsOverride: "Ты аналитик.",
    scheduleCron: null, scheduleTz: "Asia/Bishkek", schedulePromptOverride: null, enabled: true, mcpUrl: DEFAULT_MCP,
  };
  const before = computeAiAgentConfigHash(input);
  AI_AGENT_DISABLED_BUILTIN_TOOLS.push("bash");
  try {
    assert.notEqual(computeAiAgentConfigHash(input), before, "список выключенных инструментов влияет на хеш");
  } finally {
    AI_AGENT_DISABLED_BUILTIN_TOOLS.pop();
  }
  assert.equal(computeAiAgentConfigHash(input), before);
  assert.deepEqual([...AI_AGENT_DISABLED_BUILTIN_TOOLS], ["web_search", "web_fetch"]);
});

test("пункт 2: сессия получает id запуска CRM в metadata (и ключ агента) — по нему можно сопоставить «осиротевшую» сессию", async () => {
  const { claude, deps, ctx } = runSetup();
  await startAiAgentRun(ctx, { key: "director", text: "Покажи настройки", sendAuthority: false, requestId: REQ_ID }, deps);
  const body = claude.callsFor("POST", "/v1/sessions")[0].body;
  assert.deepEqual(body.metadata, { evo_run_id: RUN_ID, evo_agent_key: "director" });
  assert.ok(Object.keys(body.metadata).length <= 16 && Object.entries(body.metadata).every(([k, v]) => k.length <= 64 && v.length <= 512));
  assert.ok(!JSON.stringify(body.metadata).includes("Покажи настройки"), "в metadata нет текста поручения");
});

const failingLink = () => (args) => (args.p_patch.sessionId ? { error: { code: "XX000", message: "db down" } } : { data: { ok: true } });

test("пункт 2: запись сессии в запуск не удалась — сессия останавливается (user.interrupt), запуск failed, отказ правдив, в журнале id", async () => {
  const { serviceRpc, claude, deps, logs, ctx } = runSetup({
    service: { ai_agent_runtime_run_update_v1: failingLink() },
    routes: { "POST /v1/sessions/sesn_1/events": { data: [] } },
  });
  const result = await startAiAgentRun(ctx, { key: "director", text: "Секретный текст поручения", sendAuthority: false, requestId: REQ_ID }, deps);
  assert.equal(result.ok, false);
  // Не «unavailable»: интерфейс сохраняет id запроса только при нём, а повтор с тем же id вернул бы этот же failed-запуск без сессии.
  assert.equal(result.code, "session_unlinked");
  assert.match(result.message, /остановлена/u);

  const patches = serviceRpc.called("ai_agent_runtime_run_update_v1").map((call) => call.args.p_patch);
  assert.equal(patches.filter((patch) => patch.sessionId).length, 3, "запись сессии: попытка и два повтора");
  const marked = patches.at(-1);
  assert.deepEqual([marked.status, marked.errorCode], ["failed", "session_unlinked"]);
  const interrupt = claude.callsFor("POST", "/v1/sessions/sesn_1/events");
  assert.equal(interrupt.length, 1);
  assert.deepEqual(interrupt[0].body, { events: [{ type: "user.interrupt" }] });

  const link = logs.find((line) => line.op === "run_link");
  assert.deepEqual([link.status, link.run_id, link.session_id, link.interrupted, link.db_code], ["error", RUN_ID, "sesn_1", true, "XX000"]);
  assert.equal(logs.some((line) => line.op === "run_start" && line.status === "ok"), false, "«ok» в журнале не пишется");
  assert.ok(!JSON.stringify(logs).includes("Секретный текст"), "в журнале нет текста поручения");
});

test("пункт 2: остановить сессию тоже не вышло — отказ говорит об этом, а журнал фиксирует interrupted=false", async () => {
  const { claude, deps, logs, ctx } = runSetup({
    service: { ai_agent_runtime_run_update_v1: failingLink() },
    routes: { "POST /v1/sessions/sesn_1/events": claudeError(500, "api_error", "down") },
  });
  const result = await startAiAgentRun(ctx, { key: "director", text: "Привет", sendAuthority: false, requestId: REQ_ID }, deps);
  assert.deepEqual([result.ok, result.code], [false, "session_unlinked"]);
  assert.match(result.message, /остановить её не удалось/u);
  assert.equal(logs.find((line) => line.op === "run_link").interrupted, false);
  assert.ok(claude.callsFor("POST", "/v1/sessions/sesn_1/events").length >= 1);
});

test("пункт 2: ответ на создание сессии не получен (обрыв, 5xx) — запуск failed с честным «не подтверждено», 4xx и 429 — прежний текст", async () => {
  const lost = runSetup();
  // Подставной fetch обрывается → клиент превращает это в сетевую ошибку (status 0): ответа на создание нет.
  const lostFetch = { ...lost.claude, fetch: async () => { throw new TypeError("socket hang up"); } };
  const networkDeps = runtimeDeps({ claude: lostFetch, service: lost.serviceRpc }).deps;
  const network = await startAiAgentRun(lost.ctx, { key: "director", text: "Привет", sendAuthority: false, requestId: REQ_ID }, networkDeps);
  assert.deepEqual([network.ok, network.code], [false, "create_unconfirmed"]);
  assert.match(network.message, /не подтвердил создание сессии/u);
  const networkPatch = lost.serviceRpc.called("ai_agent_runtime_run_update_v1").at(-1).args.p_patch;
  assert.deepEqual([networkPatch.status, networkPatch.errorCode], ["failed", "create_unconfirmed"]);
  assert.match(networkPatch.errorMessage, /могла быть создана без записи в CRM/u);

  const server = runSetup({ routes: { "POST /v1/sessions": claudeError(503, "overloaded_error", "later") } });
  const overloaded = await startAiAgentRun(server.ctx, { key: "director", text: "Привет", sendAuthority: false, requestId: REQ_ID }, server.deps);
  assert.equal(overloaded.code, "create_unconfirmed");
  assert.match(overloaded.message, /не подтвердил создание сессии/u);
  assert.equal(server.logs.find((line) => line.op === "run_start").ambiguous, true);
  assert.equal(server.claude.callsFor("POST", "/v1/sessions").length, 1, "после 5xx сессия не создаётся повторно");

  const refused = runSetup({ routes: { "POST /v1/sessions": claudeError(400, "invalid_request_error", "environment archived") } });
  const bad = await startAiAgentRun(refused.ctx, { key: "director", text: "Привет", sendAuthority: false, requestId: REQ_ID }, refused.deps);
  assert.equal(bad.message, "Claude не принял запрос. Повторите позже");
  assert.equal(refused.logs.find((line) => line.op === "run_start").ambiguous, undefined);
});

test("пункт 3: создание агента повторяется только при 429; потерянный ответ (5xx, обрыв) не создаёт второго агента", async () => {
  const delays = [];
  let attempts = 0;
  const claude = fakeClaude({
    "POST /v1/agents": () => {
      attempts += 1;
      return attempts < 3 ? new Response(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "slow" } }), { status: 429 }) : { id: "agent_1", version: 1 };
    },
  });
  const client = createAnthropicClient({ fetch: claude.fetch, apiKey: CLAUDE_TEST_KEY, sleep: async (ms) => { delays.push(ms); } });
  assert.equal((await client.agents.create({ name: "x" })).id, "agent_1");
  assert.equal(attempts, 3, "429 повторяется");

  const broken = fakeClaude({ "POST /v1/agents": claudeError(500, "api_error", "boom") });
  const brokenClient = createAnthropicClient({ fetch: broken.fetch, apiKey: CLAUDE_TEST_KEY, sleep: async () => {} });
  await assert.rejects(brokenClient.agents.create({ name: "x" }), (error) => error.status === 500);
  assert.equal(broken.callsFor("POST", "/v1/agents").length, 1);

  let hangs = 0;
  const down = createAnthropicClient({ fetch: async () => { hangs += 1; throw new TypeError("fetch failed"); }, apiKey: CLAUDE_TEST_KEY, sleep: async () => {} });
  await assert.rejects(down.agents.create({ name: "x" }), (error) => error.type === "network_error");
  assert.equal(hangs, 1, "после обрыва второй запрос на создание не уходит");
});

test("пункт 3: списки агентов и хранилищ читаются постранично, по 100, без архивных", async () => {
  const claude = fakeClaude({
    "GET /v1/agents": (call) => (call.query.page === "p2" ? { data: [{ id: "agent_2" }], next_page: null } : { data: [{ id: "agent_1" }], next_page: "p2" }),
    "GET /v1/vaults": { data: [{ id: "vlt_1" }], next_page: null },
  });
  const client = createAnthropicClient({ fetch: claude.fetch, apiKey: CLAUDE_TEST_KEY });
  assert.deepEqual((await client.agents.list()).map((item) => item.id), ["agent_1", "agent_2"]);
  assert.deepEqual((await client.vaults.list()).map((item) => item.id), ["vlt_1"]);
  assert.deepEqual(claude.callsFor("GET", "/v1/agents").map((call) => [call.query.limit, call.query.page ?? null, call.query.include_archived ?? null]), [["100", null, null], ["100", "p2", null]]);
});

const keyed = (id, key, extra = {}) => ({ id, archived_at: null, created_at: "2026-10-21T10:00:00Z", metadata: { evo_agent_key: key }, ...extra });

test("пункт 3: агент и хранилище, уже созданные в Claude (ответ на создание потерян), находятся по metadata.evo_agent_key и не создаются заново", async () => {
  const { service, claude, deps, ctx } = syncSetup({ routes: {
    "GET /v1/agents": { data: [keyed("agent_other", "sales"), keyed("agent_found", "director", { version: 2 })], next_page: null },
    "GET /v1/vaults": { data: [keyed("vlt_found", "director"), keyed("vlt_archived", "director", { archived_at: "2026-10-22T00:00:00Z" })], next_page: null },
    "GET /v1/agents/:a": { id: "agent_found", version: 2, archived_at: null },
    "POST /v1/agents/:a": { id: "agent_found", version: 3 },
  } });
  const result = await syncAiAgent(ctx, { key: "director", requestId: REQ_ID }, deps);
  assert.equal(result.ok, true);
  assert.equal(claude.callsFor("POST", "/v1/agents").length, 0, "второй агент не создан");
  assert.equal(claude.callsFor("POST", "/v1/vaults").length, 0, "второе хранилище не создано");
  assert.equal(claude.callsFor("POST", "/v1/agents/agent_found")[0].body.version, 2, "найденный агент обновлён по актуальной версии");
  assert.deepEqual([result.created.agent, result.created.vault, result.agentVersion], [false, false, 3]);
  assert.ok(result.warnings.some((line) => /Агент с этим ключом уже был в Claude/u.test(line)));
  assert.ok(result.warnings.some((line) => /Хранилище токена с этим ключом уже было в Claude/u.test(line)));
  assert.ok(claude.callsFor("POST", "/v1/vaults/vlt_found/credentials").length === 1, "токен записан в найденное хранилище");
  const last = records(service).at(-1);
  assert.deepEqual([last.claudeAgentId, last.vaultId, last.status], ["agent_found", "vlt_found", "ok"]);
});

test("пункт 3: несколько агентов с одним ключом — берётся самый ранний, о лишних сказано в предупреждении; чужие ключи и архивные не мешают", async () => {
  const { claude, deps, ctx } = syncSetup({ routes: {
    "GET /v1/agents": { data: [
      keyed("agent_late", "director", { created_at: "2026-10-23T10:00:00Z" }),
      keyed("agent_early", "director", { created_at: "2026-10-20T10:00:00Z" }),
      keyed("agent_archived", "director", { created_at: "2026-10-01T10:00:00Z", archived_at: "2026-10-02T00:00:00Z" }),
    ], next_page: null },
    "GET /v1/agents/:a": (call) => ({ id: call.path.split("/").at(-1), version: 1, archived_at: null }),
    "POST /v1/agents/:a": { id: "agent_early", version: 2 },
  } });
  const result = await syncAiAgent(ctx, { key: "director", requestId: REQ_ID }, deps);
  assert.equal(result.ok, true);
  assert.equal(claude.callsFor("POST", "/v1/agents/agent_early").length, 1);
  assert.equal(claude.callsFor("POST", "/v1/agents").length, 0);
  assert.ok(result.warnings.some((line) => /лишние агенты/u.test(line)));
});

test("пункт 3: список агентов не прочитан — синхронизация честно падает и ничего не создаёт вслепую", async () => {
  const { service, claude, deps, ctx } = syncSetup({ routes: { "GET /v1/agents": claudeError(500, "api_error", "list down") } });
  const result = await syncAiAgent(ctx, { key: "director", requestId: REQ_ID }, deps);
  assert.deepEqual([result.ok, result.code], [false, "anthropic_error"]);
  assert.equal(claude.callsFor("POST", "/v1/agents").length, 0);
  assert.equal(records(service).at(-1).status, "error");
});

test("пункт 5: request-id из заголовка (запасной — request_id тела) остаётся на ошибке Claude; мусорный идентификатор отбрасывается", async () => {
  const withHeader = fakeClaude({ "GET /v1/agents/a1": () => new Response(
    JSON.stringify({ type: "error", error: { type: "not_found_error", message: "gone" }, request_id: "req_from_body" }),
    { status: 404, headers: { "request-id": "req_011CSHoEeqs5C35K2UUqR7Fy" } },
  ) });
  const client = createAnthropicClient({ fetch: withHeader.fetch, apiKey: CLAUDE_TEST_KEY });
  await assert.rejects(client.agents.get("a1"), (error) => error.status === 404 && error.requestId === "req_011CSHoEeqs5C35K2UUqR7Fy");

  const bodyOnly = fakeClaude({ "GET /v1/agents/a2": { status: 400, body: { type: "error", error: { type: "invalid_request_error", message: "bad" }, request_id: "req_only_body" } } });
  await assert.rejects(createAnthropicClient({ fetch: bodyOnly.fetch, apiKey: CLAUDE_TEST_KEY }).agents.get("a2"), (error) => error.requestId === "req_only_body");

  const junk = fakeClaude({ "GET /v1/agents/a3": () => new Response("not json", { status: 502, headers: { "request-id": "bad id; with spaces <script>" } }) });
  await assert.rejects(createAnthropicClient({ fetch: junk.fetch, apiKey: CLAUDE_TEST_KEY, sleep: async () => {} }).agents.get("a3"), (error) => error.status === 502 && error.requestId === null);

  const none = createAnthropicClient({ fetch: async () => { throw new TypeError("fetch failed"); }, apiKey: CLAUDE_TEST_KEY, sleep: async () => {} });
  await assert.rejects(none.agents.get("a4"), (error) => error.requestId === null);
});

test("пункт 5: в журнале запуска — id запуска, id сессии, длительность и request-id Claude; ни текстов, ни ключа", async () => {
  let clock = NOW;
  const ok = runSetup();
  const okDeps = { ...ok.deps, now: () => (clock += 1_500) };
  await startAiAgentRun(ok.ctx, { key: "director", text: "Секретный текст", sendAuthority: false, requestId: REQ_ID }, okDeps);
  const started = ok.logs.find((line) => line.op === "run_start");
  assert.deepEqual([started.status, started.run_id, started.session_id], ["ok", RUN_ID, "sesn_1"]);
  assert.ok(started.duration_ms > 0);

  const failing = runSetup({ routes: { "POST /v1/sessions": () => new Response(
    JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "bad" } }),
    { status: 400, headers: { "request-id": "req_011FAILED" } },
  ) } });
  await startAiAgentRun(failing.ctx, { key: "director", text: "Секретный текст", sendAuthority: false, requestId: REQ_ID }, failing.deps);
  const failed = failing.logs.find((line) => line.op === "run_start");
  assert.deepEqual([failed.status, failed.run_id, failed.request_id, failed.http], ["error", RUN_ID, "req_011FAILED", 400]);

  const follow = runSetup({ routes: { "GET /v1/sessions/sesn_1": { id: "sesn_1", status: "idle" }, "POST /v1/sessions/sesn_1/events": { data: [] } } });
  await followUpAiAgentRun(follow.ctx, { runId: RUN_ID, text: "Секретный текст", requestId: REQ_ID }, follow.deps);
  const followed = follow.logs.find((line) => line.op === "run_follow_up");
  assert.deepEqual([followed.run_id, followed.session_id], [RUN_ID, "sesn_1"]);

  const everything = JSON.stringify([ok.logs, failing.logs, follow.logs]);
  assert.ok(!everything.includes("Секретный текст"));
  assert.ok(!everything.includes(CLAUDE_TEST_KEY));
});

// One adapter for the Claude API (owner rule 04.12.2026): both callers — AI agents and Эви — send the same
// protocol version through it; each passes its own key and keeps its own retries and timeouts.

test("headers carry the caller's key, one protocol version and the beta value only when given", () => {
  assert.deepEqual({ ...anthropicHeaders("key-a") }, {
    "x-api-key": "key-a", "anthropic-version": ANTHROPIC_API_VERSION, "content-type": "application/json",
  });
  assert.deepEqual({ ...anthropicHeaders("key-b", "beta-1") }, {
    "x-api-key": "key-b", "anthropic-version": ANTHROPIC_API_VERSION, "anthropic-beta": "beta-1", "content-type": "application/json",
  });
  assert.ok(Object.isFrozen(anthropicHeaders("key-a")));
  assert.equal(ANTHROPIC_API_BASE_URL, "https://api.anthropic.com");
});

test("one request: method, headers, body, timeout signal and cache reach fetch; no body or cache when absent", async () => {
  const calls = [];
  const fetch = async (url, init) => { calls.push({ url, init }); return new Response("{}"); };
  const headers = anthropicHeaders("key-a");
  await sendAnthropicRequest({ fetch, url: `${ANTHROPIC_API_BASE_URL}/v1/messages`, method: "POST", headers, body: "{\"a\":1}", timeoutMs: 1_000, cache: "no-store" });
  await sendAnthropicRequest({ fetch, url: `${ANTHROPIC_API_BASE_URL}/v1/agents`, method: "GET", headers, timeoutMs: 1_000 });
  assert.equal(calls[0].url, "https://api.anthropic.com/v1/messages");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers, headers);
  assert.equal(calls[0].init.body, "{\"a\":1}");
  assert.equal(calls[0].init.cache, "no-store");
  assert.ok(calls[0].init.signal instanceof AbortSignal);
  assert.equal(calls[1].init.method, "GET");
  assert.equal("body" in calls[1].init, false);
  assert.equal("cache" in calls[1].init, false);
});

test("a timeout rejects with the TimeoutError Эви treats as final, not a network retry", async () => {
  const fetch = (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener("abort", () => reject(init.signal.reason));
  });
  const keepAlive = setTimeout(() => {}, 5_000); // AbortSignal.timeout's timer does not hold the event loop
  try {
    await assert.rejects(
      sendAnthropicRequest({ fetch, url: ANTHROPIC_API_BASE_URL, method: "GET", headers: anthropicHeaders("k"), timeoutMs: 5 }),
      (error) => error instanceof DOMException && error.name === "TimeoutError",
    );
  } finally {
    clearTimeout(keepAlive);
  }
});
