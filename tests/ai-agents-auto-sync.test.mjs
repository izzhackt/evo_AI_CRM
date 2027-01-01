// «ИИ-агенты»: автосинхронизация с Claude (03.12.2026, PLAN_CHANGES «ИИ-агенты: автосинхронизация с Claude»).
// Тесты поведения: подставная БД ведёт себя как миграция 387 (замок, пауза повторов, запись синхронизации), подставной
// Claude API — по форме документации. Проверяется: изменённый отпечаток — одна синхронизация на изменение; выключенного не
// трогаем; 401 — пауза с ростом, остальные агенты в этом проходе не пробуются, журнал понятный, шторма запросов нет; новый
// ключ — новая попытка сразу; замок общий с ручной кнопкой; без миграции 387 автосинхронизации нет; значок хаба.
// Живого Claude и боевой базы здесь нет — это техническая проверка кода, не приёмка у провайдера.
//
// node --conditions=react-server --experimental-strip-types --test tests/ai-agents-auto-sync.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { aiAgentSyncErrorReason } from "../src/lib/v3/ai-agents-view.ts";
import { autoSyncRetryAfterSeconds, runAiAgentsAutoSync } from "../src/lib/server/ai-agents/auto-sync.ts";
import { computeAiAgentConfigHash, resolveAiAgentsMcpUrl } from "../src/lib/server/ai-agents/config-hash.ts";
import { runAiAgentsMaintenance } from "../src/lib/server/ai-agents/maintenance.ts";
import { syncAiAgent } from "../src/lib/server/ai-agents/runtime.ts";
import { readAiAgentSyncBadges } from "../src/lib/server/ai-agents/sync-badges.ts";
import { CLAUDE_TEST_KEY, NOW, ORG, REQ_ID, actor, claudeError, fakeClaude, fakeRpc } from "./ai-agents-fakes.mjs";
import { createAnthropicClient } from "../src/lib/server/ai-agents/anthropic.ts";

const MCP = resolveAiAgentsMcpUrl({});
const STALE = "0".repeat(64);
const MIN = 60_000;

/** Строка агента в подставной БД: включён, синхронизирован раньше (id Claude есть), отпечаток устарел. */
function row(key, patch = {}) {
  return {
    key, title: `Агент ${key}`, model: "claude-sonnet-5-5", enabled: true, instructionsOverride: "Работай только с данными CRM.",
    scheduleCron: null, scheduleTz: "Asia/Bishkek", schedulePromptOverride: null,
    syncStatus: "ok", syncError: null, configHash: STALE,
    claudeAgentId: `agent_${key.replace("-", "")}`, claudeAgentVersion: 3, environmentId: "env_1", vaultId: `vlt_${key}`,
    credentialId: `vcrd_${key}`, deploymentId: null, mcpUrl: MCP,
    lockToken: null, lockUntil: null, attemptHash: null, failures: 0, nextAt: null,
    ...patch,
  };
}

const hashOf = (r) => computeAiAgentConfigHash({
  key: r.key, title: r.title, model: r.model, instructionsOverride: r.instructionsOverride, scheduleCron: r.scheduleCron,
  scheduleTz: r.scheduleTz, schedulePromptOverride: r.schedulePromptOverride, enabled: r.enabled, mcpUrl: MCP,
});

/**
 * Подставная БД с поведением миграции 387 (`sync_states`, `sync_claim`, `sync_release`) и 317 (`runtime_get`, `sync_record`).
 * Время — общее с рантаймом (`clock.now`). `withMigration: false` — функций 387 нет (PGRST202).
 */
function fakeDb(rows, clock, { withMigration = true } = {}) {
  const table = new Map(rows.map((r) => [r.key, { ...r }]));
  let tokens = 0;
  const iso = (ms) => (ms === null ? null : new Date(ms).toISOString());
  const handlers = {
    ai_agent_runtime_get_v1: ({ p_key }) => {
      const r = table.get(p_key);
      return { data: { ...r, configHash: r.configHash } };
    },
    ai_agent_runtime_sync_record_v1: ({ p_key, p_result }) => {
      const r = table.get(p_key);
      r.syncStatus = p_result.status;
      r.syncError = p_result.status === "error" ? (p_result.error ?? "sync_failed") : null;
      for (const name of ["claudeAgentId", "environmentId", "vaultId", "credentialId", "deploymentId", "mcpUrl", "configHash"]) {
        if (name in p_result) r[name] = p_result[name];
      }
      if ("agentVersion" in p_result) r.claudeAgentVersion = p_result.agentVersion;
      return { data: { ok: true, syncStatus: r.syncStatus } };
    },
    ai_agent_runtime_token_set_v1: () => ({ data: { tokenFingerprint: "abcdef012345" } }),
  };
  if (withMigration) {
    Object.assign(handlers, {
      ai_agent_runtime_sync_states_v1: () => ({ data: { now: iso(clock.now), agents: [...table.values()].map((r) => ({
        key: r.key, title: r.title, model: r.model, enabled: r.enabled, instructionsOverride: r.instructionsOverride,
        scheduleCron: r.scheduleCron, scheduleTz: r.scheduleTz, schedulePromptOverride: r.schedulePromptOverride,
        syncStatus: r.syncStatus, syncError: r.syncError, configHash: r.configHash, claudeAgentId: r.claudeAgentId,
        locked: r.lockUntil !== null && r.lockUntil > clock.now,
        autoSync: { attemptHash: r.attemptHash, failures: r.failures, nextAt: iso(r.nextAt) },
      })) } }),
      ai_agent_runtime_sync_claim_v1: ({ p_key, p_ttl_seconds, p_config_hash, p_attempt_hash, p_pause_seconds }) => {
        const r = table.get(p_key);
        const auto = p_config_hash !== null || p_attempt_hash !== null;
        if (r.lockUntil !== null && r.lockUntil > clock.now) return { data: { status: "busy", retryAfterSeconds: Math.ceil((r.lockUntil - clock.now) / 1000) } };
        if (auto) {
          if (!r.enabled) return { data: { status: "skipped", reason: "disabled" } };
          if (r.syncStatus === "ok" && r.configHash === p_config_hash) return { data: { status: "skipped", reason: "in_sync" } };
          if (r.attemptHash === p_attempt_hash && r.nextAt !== null && r.nextAt > clock.now) {
            return { data: { status: "skipped", reason: "backoff", retryAfterSeconds: Math.ceil((r.nextAt - clock.now) / 1000) } };
          }
        }
        tokens += 1;
        const prior = auto && r.attemptHash === p_attempt_hash ? r.failures : 0;
        r.lockToken = `tok-${tokens}`;
        r.lockUntil = clock.now + p_ttl_seconds * 1000;
        if (auto) {
          // Как миграция: неудача записана заранее, пауза не короче замка.
          r.attemptHash = p_attempt_hash;
          r.failures = prior + 1;
          r.nextAt = clock.now + Math.max(p_ttl_seconds, p_pause_seconds) * 1000;
        }
        return { data: { status: "claimed", claimToken: r.lockToken, failures: prior } };
      },
      ai_agent_runtime_sync_release_v1: ({ p_key, p_claim_token, p_outcome }) => {
        const r = table.get(p_key);
        if (r.lockToken !== p_claim_token) return { data: { released: false } };
        r.lockToken = null;
        r.lockUntil = null;
        if (p_outcome) {
          r.failures = p_outcome.ok ? 0 : r.attemptHash === p_outcome.attemptHash ? Math.max(r.failures, 1) : 1;
          r.attemptHash = p_outcome.attemptHash;
          r.nextAt = p_outcome.ok ? null : clock.now + p_outcome.retryAfterSeconds * 1000;
        }
        return { data: { released: true } };
      },
    });
  }
  return { ...fakeRpc(handlers), table };
}

/** Claude API: агента можно прочитать и обновить; `reject` — любой вызов отвечает 401. */
function claudeApi({ reject = false } = {}) {
  const denied = claudeError(401, "authentication_error", "invalid x-api-key");
  return fakeClaude(reject ? {
    "GET /v1/agents/:a": denied,
    "POST /v1/agents/:a": denied,
  } : {
    "GET /v1/agents/:a": (call) => ({ id: call.path.split("/").pop(), version: 3, archived_at: null }),
    "POST /v1/agents/:a": (call) => ({ id: call.path.split("/").pop(), version: 4 }),
  });
}

function world({ rows, reject = false, withMigration = true, apiKey = CLAUDE_TEST_KEY } = {}) {
  const clock = { now: NOW };
  const db = fakeDb(rows, clock, { withMigration });
  let claude = claudeApi({ reject });
  const logs = [];
  const env = { EVO_ANTHROPIC_API_KEY: apiKey, EVO_PLATFORM_ORGANIZATION_ID: ORG };
  const deps = {
    env: () => env,
    anthropic: () => createAnthropicClient({ fetch: (...args) => claude.fetch(...args), apiKey: env.EVO_ANTHROPIC_API_KEY, sleep: async () => {} }),
    serviceClient: async () => db.client,
    now: () => clock.now,
    randomBytes: (size) => Buffer.alloc(size, 7),
    sleep: async () => {},
    log: (line) => { logs.push(line); },
  };
  const pass = () => runAiAgentsAutoSync({ client: db.client, anthropic: deps.anthropic(), deps, organizationId: ORG, shouldStop: () => false });
  return {
    db, clock, logs, deps, env, pass,
    get claude() { return claude; },
    setClaude(next) { claude = next; },
    claudeCalls: () => claude.calls.length,
  };
}

test("изменённый отпечаток: синхронизация вызвана один раз; следующий проход ничего не шлёт; выключенный и синхронизированный не тронуты", async () => {
  const inSync = row("director");
  inSync.configHash = hashOf(inSync);
  const w = world({ rows: [row("sales"), row("curator-cn", { enabled: false }), inSync] });

  const first = await w.pass();
  assert.equal(first.status, "ok");
  assert.deepEqual([first.due, first.synced, first.failed], [1, 1, 0]);
  const updates = w.claude.calls.filter((call) => call.method === "POST");
  assert.deepEqual(updates.map((call) => call.path), ["/v1/agents/agent_sales"], "обновлён ровно один агент — тот, чей отпечаток изменился");
  assert.equal(updates[0].body.metadata.evo_config_hash, hashOf(row("sales")));
  const sales = w.db.table.get("sales");
  assert.deepEqual([sales.syncStatus, sales.configHash, sales.lockToken], ["ok", hashOf(row("sales")), null], "отпечаток записан, замок снят");
  assert.equal(w.db.called("ai_agent_runtime_sync_record_v1").filter((call) => call.args.p_result.status === "ok").length, 1);
  assert.equal(w.db.called("ai_agent_runtime_sync_record_v1")[0].args.p_actor_membership_id, null, "в журнале действий — сервис, а не сотрудник");
  assert.ok(w.logs.some((line) => line.op === "sync" && line.status === "ok" && line.trigger === "auto" && line.agent === "sales"));
  assert.equal(w.db.table.get("curator-cn").syncStatus, "ok", "выключенный агент не тронут");
  assert.equal(w.db.called("ai_agent_runtime_sync_claim_v1").length, 1, "замок брали только для одного агента");

  const callsBefore = w.claudeCalls();
  w.clock.now += 5 * MIN;
  const second = await w.pass();
  assert.deepEqual([second.due, second.synced], [0, 0]);
  assert.equal(w.claudeCalls(), callsBefore, "второй проход Claude не трогает: изменение уже отправлено");
  assert.equal(w.db.called("ai_agent_runtime_sync_claim_v1").length, 1);

  // Новое изменение (например, новые инструкции из выпуска) — снова ровно одна синхронизация.
  w.db.table.get("sales").instructionsOverride = "Новые правила.";
  w.clock.now += 5 * MIN;
  const third = await w.pass();
  assert.deepEqual([third.due, third.synced], [1, 1]);
  assert.equal(w.claude.calls.filter((call) => call.method === "POST").length, 2);
});

test("401: одна попытка, остальные агенты в этом проходе не пробуются, пауза растёт 10 мин → 30 мин → 1 ч; журнал понятный; шторма нет", async () => {
  const w = world({ rows: [row("sales"), row("director"), row("curator-my")], reject: true });

  const first = await w.pass();
  assert.equal(w.claudeCalls(), 1, "ключ отклонён на первом агенте — до остальных Claude не дёргаем");
  assert.equal(first.authStopped, true);
  assert.deepEqual([first.failed, first.synced], [1, 0]);
  const sales = w.db.table.get("sales");
  assert.equal(sales.syncStatus, "error");
  assert.match(sales.syncError, /^authentication_error/u, "в БД — тип ошибки Claude (хаб переводит его в слова)");
  assert.deepEqual([sales.failures, sales.nextAt - w.clock.now, sales.lockToken], [1, 10 * MIN, null], "пауза 10 минут, замок снят");
  const line = w.logs.find((entry) => entry.op === "auto_sync");
  assert.deepEqual(line, { op: "auto_sync", status: "error", agent: "sales", code: "anthropic_error", http: 401, reason: "claude_key_rejected", failures: 1, retry_in_s: 600 });
  assert.ok(!JSON.stringify(w.logs).includes(CLAUDE_TEST_KEY), "ключа в журнале нет");

  // Через 5 минут: первый агент на паузе, пробуем следующего — снова одна попытка.
  w.clock.now += 5 * MIN;
  const second = await w.pass();
  assert.equal(w.claudeCalls(), 2);
  assert.deepEqual([second.backoff, second.failed], [1, 1]);
  // Через 5 минут: двое на паузе (sales до +10, director до +15), третий пробуется.
  w.clock.now += 5 * MIN;
  await w.pass();
  // Проходы каждые 5 минут в течение суток: попыток мало, пауза растёт.
  for (let minute = 15; minute <= 24 * 60; minute += 5) {
    w.clock.now = NOW + minute * MIN;
    await w.pass();
  }
  const perAgent = (id) => w.claude.callsFor("GET", `/v1/agents/${id}`).length;
  assert.ok(perAgent("agent_sales") <= 8, `за сутки к одному агенту не больше 8 попыток (было ${perAgent("agent_sales")})`);
  assert.ok(w.claudeCalls() <= 24, `за сутки всего не больше 24 запросов к Claude на троих (было ${w.claudeCalls()})`);
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(autoSyncRetryAfterSeconds), [600, 1800, 3600, 10800, 21600, 21600]);
  assert.ok(w.db.table.get("sales").failures >= 5, "неудачи считаются подряд для одной и той же попытки");
});

test("процесс убит посреди синхронизации (замок не снят): пауза уже стоит и растёт, а не повтор каждые 10 минут; значок «не отправлено»", async () => {
  const w = world({ rows: [row("sales")] });
  // Claude «висит»: синхронизация начинается, процесс убивают до снятия замка — эмулируем, бросив управление посреди вызова.
  let hang;
  w.setClaude({ fetch: () => new Promise((resolve) => { hang = resolve; }), calls: [], callsFor: () => [] });
  void w.pass();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(hang, "синхронизация дошла до Claude");
  const sales = w.db.table.get("sales");
  assert.deepEqual([sales.syncStatus, sales.failures, sales.nextAt - w.clock.now], ["pending", 1, 10 * MIN], "неудача записана при взятии замка");
  // Процесс умер: замок истёк через 10 минут, но пауза для той же попытки — до +10 минут, а потом растёт.
  w.setClaude(claudeApi({ reject: true }));
  w.clock.now += 5 * MIN;
  const early = await w.pass();
  assert.deepEqual([early.backoff, early.failed, w.claudeCalls()], [1, 0, 0], "через 5 минут — пауза, Claude не трогаем");
  assert.deepEqual(await readAiAgentSyncBadges(ORG, ["sales"], w.deps), {}, "пока замок держится, синхронизация считается идущей");
  w.clock.now += 6 * MIN;
  assert.deepEqual(await readAiAgentSyncBadges(ORG, ["sales"], w.deps), { sales: { reason: null } }, "оборванная синхронизация — «не отправлено»");
  const retry = await w.pass();
  assert.equal(retry.failed, 1);
  assert.deepEqual([sales.failures, sales.nextAt - w.clock.now], [2, 30 * MIN], "вторая неудача той же попытки — пауза 30 минут");
});

test("новый ключ Claude — новая попытка сразу, без ожидания паузы; удача сбрасывает паузу", async () => {
  const w = world({ rows: [row("sales")], reject: true });
  await w.pass();
  assert.equal(w.db.table.get("sales").failures, 1);
  w.clock.now += 1 * MIN;
  await w.pass();
  assert.equal(w.claudeCalls(), 1, "тот же ключ — ждём паузу");

  w.env.EVO_ANTHROPIC_API_KEY = "sk-ant-test-1111111111111111111111";
  w.setClaude(claudeApi());
  const after = await w.pass();
  assert.deepEqual([after.synced, after.failed], [1, 0]);
  const sales = w.db.table.get("sales");
  assert.deepEqual([sales.syncStatus, sales.failures, sales.nextAt, sales.syncError], ["ok", 0, null, null]);
});

test("замок общий с ручной кнопкой: занятого агента автосинхронизация пропускает, ручная кнопка при чужом замке отвечает «уже идёт»", async () => {
  const w = world({ rows: [row("sales", { lockToken: "manual", lockUntil: NOW + 2 * MIN })] });
  const busy = await w.pass();
  assert.deepEqual([busy.busy, busy.synced], [1, 0]);
  assert.equal(w.claudeCalls(), 0);
  assert.equal(w.db.called("ai_agent_runtime_sync_claim_v1").length, 0, "занятость видна уже в прочитанном");

  const manual = await syncAiAgent({ staffClient: {}, actor: actor() }, { key: "sales", requestId: REQ_ID }, w.deps);
  assert.deepEqual([manual.ok, manual.code], [false, "conflict"]);
  assert.equal(w.claudeCalls(), 0, "при чужом замке Claude не вызывается");

  // Замок просрочен (упавший процесс): следующий проход берёт его сам.
  w.clock.now += 3 * MIN;
  const freed = await w.pass();
  assert.equal(freed.synced, 1);

  // Ручная кнопка берёт замок и снимает его за собой.
  w.db.table.get("sales").instructionsOverride = "Ещё правила.";
  const ok = await syncAiAgent({ staffClient: {}, actor: actor() }, { key: "sales", requestId: REQ_ID }, w.deps);
  assert.equal(ok.ok, true);
  const claims = w.db.called("ai_agent_runtime_sync_claim_v1");
  assert.deepEqual([claims.at(-1).args.p_config_hash, claims.at(-1).args.p_attempt_hash], [null, null], "ручной замок без хешей: пауза автосинхронизации кнопке не мешает");
  assert.equal(w.db.table.get("sales").lockToken, null);
  assert.equal(w.db.called("ai_agent_runtime_sync_record_v1").at(-1).args.p_actor_membership_id, actor().membershipId);
});

test("без миграции 387 автосинхронизации нет (без общего замка не синхронизируем); ручная кнопка работает как раньше", async () => {
  const w = world({ rows: [row("sales")], withMigration: false });
  const summary = await w.pass();
  assert.deepEqual([summary.status, summary.reason, summary.synced], ["unavailable", "migration_missing", 0]);
  assert.equal(w.claudeCalls(), 0);
  const manual = await syncAiAgent({ staffClient: {}, actor: actor() }, { key: "sales", requestId: REQ_ID }, w.deps);
  assert.equal(manual.ok, true);
});

test("включённый агент без своего текста синхронизируется стандартными правилами; агент без ключа Claude — раздел выключен", async () => {
  // С 31.12.2026 стандартные правила есть у всех семи агентов, поэтому «агента без правил» в каталоге не бывает.
  const standard = world({ rows: [row("curator-tr", { instructionsOverride: null })] });
  const summary = await standard.pass();
  assert.deepEqual([summary.due, summary.noInstructions, summary.synced], [1, 0, 1]);
  const noKey = world({ rows: [row("sales")], apiKey: "" });
  assert.equal((await noKey.pass()).reason, "api_key_missing");
});

test("сервисный прогон: автосинхронизация — его шаг; итог в строке журнала словами и числами; 401 — код выхода 1", async () => {
  const w = world({ rows: [row("sales")], reject: true });
  const lockPath = `/tmp/evo-auto-sync-test-${process.pid}.lock`;
  const report = await runAiAgentsMaintenance(w.deps, { lockPath });
  assert.equal(report.log.auto_sync, "ok");
  assert.equal(report.log.auto_sync_due, 1);
  assert.equal(report.log.auto_sync_failed, 1);
  assert.equal(report.log.auto_sync_key_rejected, true);
  assert.equal(report.exitCode, 1);
});

test("значок хаба: упавшая синхронизация — причина словами; изменения не отправлены — без причины; выключенный, синхронизированный и чужой — без значка", async () => {
  const inSync = row("director");
  inSync.configHash = hashOf(inSync);
  const w = world({ rows: [
    row("sales", { syncStatus: "error", syncError: "authentication_error [request-id req_1]: invalid x-api-key" }),
    row("curator-cn"),
    row("curator-my", { enabled: false }),
    inSync,
    row("curator-eu", { syncStatus: "never", configHash: null }),
  ] });
  const badges = await readAiAgentSyncBadges(ORG, ["sales", "curator-cn", "curator-my", "director", "curator-eu"], w.deps);
  assert.deepEqual(badges, { sales: { reason: "Claude отклонил ключ API" }, "curator-cn": { reason: null } });
  assert.deepEqual(await readAiAgentSyncBadges(ORG, ["director"], w.deps), {});
  const without = world({ rows: [row("sales")], withMigration: false });
  assert.deepEqual(await readAiAgentSyncBadges(ORG, ["sales"], without.deps), {}, "без миграции — значков нет, страница не падает");
  assert.deepEqual(await readAiAgentSyncBadges(ORG, [], w.deps), {});
});

test("причина ошибки синхронизации словами: тип ошибки Claude не попадает на экран сырым", () => {
  assert.equal(aiAgentSyncErrorReason("authentication_error [request-id req_x]: invalid x-api-key"), "Claude отклонил ключ API");
  assert.equal(aiAgentSyncErrorReason("permission_error: nope"), "Claude отклонил ключ API");
  assert.equal(aiAgentSyncErrorReason("rate_limit_error: slow"), "Claude ограничил число запросов");
  assert.equal(aiAgentSyncErrorReason("overloaded_error: later"), "Claude временно недоступен");
  assert.equal(aiAgentSyncErrorReason("network_error: Нет связи с Claude API"), "Claude временно недоступен");
  assert.equal(aiAgentSyncErrorReason("ошибка CRM при синхронизации"), "ошибка CRM");
  assert.equal(aiAgentSyncErrorReason("Среду Claude сейчас создаёт другая синхронизация. Повторите через минуту"), "среду Claude создаёт другая синхронизация");
  assert.equal(aiAgentSyncErrorReason("invalid_request_error: bad field"), "Claude вернул ошибку");
  assert.equal(aiAgentSyncErrorReason(null), null);
  assert.equal(aiAgentSyncErrorReason("  "), null);
});
