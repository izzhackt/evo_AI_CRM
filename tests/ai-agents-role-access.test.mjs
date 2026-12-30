// «ИИ-агенты»: каждый видит и поручает только своим агентам (решения владельца 27.11, 29.11 и 28.12.2026). Чей агент, решает
// база: `platform_private.ai_agent_role_keys` (миграции 421 и 492; на живой базе — supabase/tests/platform_ai_agent_role_scope.sql
// и platform_curator_own_scope.sql). Здесь — приложение: отказ базы доходит до сотрудника отказом, до Claude, записи и отправки;
// в просмотре роли, где база видит администратора, лишних агентов убирает само приложение; кнопки карточки дела — только
// агентов-кураторов. Сотрудники, права, запуски и черновики выдуманы; база, Claude и service — подставные
// (tests/ai-agents-fakes.mjs).
//
//   node --conditions=react-server --experimental-strip-types --test tests/ai-agents-role-access.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

import { AI_AGENT_CATALOG } from "../src/lib/ai-agents/contract.ts";
import { AI_AGENTS_CURATOR_KEYS, aiAgentPreviewKeys } from "../src/lib/server/ai-agents/agent-access.ts";
import {
  decideAiAgentDraft,
  followUpAiAgentRun,
  interruptAiAgentRun,
  loadAiAgentRunTranscript,
  pollAiAgentRun,
  startAiAgentRun,
} from "../src/lib/server/ai-agents/runtime.ts";
import { AI_AGENTS_IDLE, aiAgentRunOnly, aiAgentsErrorCopy, aiAgentsListOnly } from "../src/lib/v3/ai-agents-view.ts";
import { CLAUDE_TEST_KEY, ORG, fakeClaude, fakeRpc, runtimeDeps } from "./ai-agents-fakes.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const uuid = (n) => `11111111-2222-4333-8444-${String(n).padStart(12, "0")}`;
const assignment = (n, kind, key = null) => ({
  id: uuid(n), roleId: uuid(100 + n), label: `Роль синтетическая ${n}`, bundleId: uuid(200 + n), bundleVersion: 1,
  scope: { kind, key, resourceKind: null },
});
const staff = (permissionKeys, assignments = [assignment(1, "own")]) => ({ systemRole: "staff", presentationRole: null, permissionKeys, assignments });

// Наборы прав повторяют шаблоны миграции 173 (Sales, Admissions) в главном.
const SALES_KEYS = ["ai.agent.use", "lead.read", "lead.sales.workflow.manage", "client.read", "case.read.summary", "sales.register.read", "sales.register.manage"];
const CURATOR_KEYS = ["ai.agent.use", "lead.read", "client.read", "case.read.full", "case.read.summary", "profile.read.full", "document.read.full", "task.manage"];
const CURATORS = ["curator-cn", "curator-my", "curator-eu", "curator-ae", "curator-tr"];

const ADMIN = { systemRole: "admin", presentationRole: null, permissionKeys: [], assignments: [] };
const SALESPERSON = staff(SALES_KEYS);
const CURATOR_CN = staff(CURATOR_KEYS, [assignment(3, "direction", "CN")]);
/** Куратор с областью «свои дела»: направление у него только в карточке сотрудника, в снимке прав его нет. */
const CURATOR_OWN = staff(CURATOR_KEYS);

test("своего списка агентов у приложения нет: сотруднику и администратору отвечает база", () => {
  for (const [name, actor] of [["администратор", ADMIN], ["продажник", SALESPERSON], ["куратор Китая", CURATOR_CN], ["куратор со своими делами", CURATOR_OWN]]) {
    assert.equal(aiAgentPreviewKeys(actor), null, name);
  }
});

test("просмотр роли администратором — сама роль: «Продажи» — агент продаж, «Сопровождение» — агенты-кураторы, никогда «Директор»", () => {
  // Права и назначения в снимке — администратора; показанная роль их не наследует.
  const preview = (presentationRole) => ({ ...ADMIN, presentationRole, permissionKeys: [...SALES_KEYS, ...CURATOR_KEYS], assignments: [assignment(10, "direction", "CN")] });
  assert.deepEqual(aiAgentPreviewKeys(preview("sales")), [], "Closer не для рядовых продажников (владелец 28.12.2026)");
  assert.deepEqual(aiAgentPreviewKeys(preview("admissions")), CURATORS, "у роли нет человека и направления");
  assert.equal(aiAgentPreviewKeys(preview("admin")), null);
});

test("список в просмотре роли: только её агенты, сводка за 7 дней — суммы по ним же (как у базы)", () => {
  const stats = (runs7d, costCents7d, draftsPending) => ({ runs7d, runsRunning: 0, failed7d: 1, actions7d: 0, costCents7d, draftsPending, lastRunAt: null, lastRunStatus: null, lastDigestAt: null, runsPerDay14: [] });
  const agents = AI_AGENT_CATALOG.map((entry, index) => ({ ...entry, enabled: index < 4, autoSend: false, model: "claude-sonnet-5-5", hasInstructionsOverride: false, sync: {}, stats: stats(10 + index, 100 * (index + 1), index) }));
  const list = { agents, org: { responsibleMembershipId: null, responsibleName: null }, summary: { enabled: 4, runs7d: 108, costCents7d: 3600, draftsPending: 28 }, canManage: false, isAdmin: false, now: "2026-11-29T10:00:00.000Z" };
  const sales = aiAgentsListOnly(list, ["sales"]);
  assert.deepEqual(sales.agents.map((agent) => agent.key), ["sales"]);
  assert.deepEqual(sales.summary, { enabled: 1, runs7d: 11, costCents7d: 200, draftsPending: 1 }, "числа шапки — только «Продаж»");
  const curator = aiAgentsListOnly(list, ["curator-my", "curator-cn"]);
  assert.deepEqual(curator.agents.map((agent) => agent.key), ["curator-cn", "curator-my"]);
  assert.deepEqual(curator.summary, { enabled: 2, runs7d: 25, costCents7d: 700, draftsPending: 5 });
  assert.deepEqual(aiAgentsListOnly(list, AI_AGENT_CATALOG.map((entry) => entry.key)).summary, { enabled: 4, runs7d: 108, costCents7d: 3600, draftsPending: 28 }, "все агенты — та же сводка, что у базы");
  assert.deepEqual(aiAgentsListOnly(list, []).agents, []);
  assert.equal(list.agents.length, 8, "исходный список не меняется");
});

test("чтения раздела: сотруднику — ровно то, что отобрала база, и её отказ в чужом агенте; в просмотре роли лишних убирает приложение", async () => {
  const { readAiAgents, readAiAgent } = await moduleOf("src/lib/v3/ai-agents-source.ts");
  const fixtures = createRequire(import.meta.url)("./e2e/ai-agents-next-fixtures.cjs").makeFixtures(AI_AGENT_CATALOG);
  const only = (...keys) => aiAgentsListOnly(fixtures.LIST, keys);
  const reads = (list) => ({ staffRpc: fakeRpc({
    ai_agents_list_v1: () => ({ data: list }),
    ai_agents_get_v1: ({ p_key: key }) => (list.agents.some((agent) => agent.key === key) ? { data: fixtures.detail(key) } : REFUSED),
  }), service: fakeRpc(), claude: fakeClaude() });
  const keysOf = (result) => (assert.equal(result.status, "available"), result.data.agents.map((agent) => agent.key));

  // Куратор Малайзии: в базе ему открыт один агент — столько же и на экране; Китай по адресу не открыть.
  const malaysia = reads(only("curator-my"));
  await asStaff(person(CURATOR_OWN, 8), malaysia, async () => {
    assert.deepEqual(keysOf(await readAiAgents(globalThis.__aia.actor)), ["curator-my"]);
    assert.equal((await readAiAgent(globalThis.__aia.actor, "curator-my")).status, "available");
    assert.deepEqual(await readAiAgent(globalThis.__aia.actor, "curator-cn"), { status: "denied" });
  });
  // Просмотр роли: база отвечает как администратору — всеми восемью.
  const everything = reads(fixtures.LIST);
  for (const [presentationRole, keys, foreign] of [["sales", [], "sales"], ["admissions", CURATORS, "sales"]]) {
    await asStaff(person({ ...ADMIN, presentationRole }, 9), everything, async () => {
      assert.deepEqual(keysOf(await readAiAgents(globalThis.__aia.actor)), keys, presentationRole);
      const before = everything.staffRpc.called("ai_agents_get_v1").length;
      assert.deepEqual(await readAiAgent(globalThis.__aia.actor, foreign), { status: "denied" }, `${presentationRole} → ${foreign}`);
      assert.equal(everything.staffRpc.called("ai_agents_get_v1").length, before, "чужого агента роли у базы и не спрашивают");
    });
  }
  await asStaff(person(ADMIN, 10), everything, async () => assert.equal(keysOf(await readAiAgents(globalThis.__aia.actor)).length, 8));
});

test("?run= страницы агента: запуск другого агента — «такого нет»; свой запуск и отказы базы — как прочитаны", () => {
  const run = (agentKey) => ({ status: "available", data: { run: { id: uuid(700), agentKey }, actions: [{ id: "a1" }], drafts: [{ id: "d1" }] } });
  assert.deepEqual(aiAgentRunOnly(run("director"), "sales"), { status: "missing" }, "хроника, действия и черновики чужого запуска не идут дальше");
  assert.deepEqual(aiAgentRunOnly(run("curator-my"), "curator-cn"), { status: "missing" }, "соседняя страна — тоже чужой агент");
  const own = run("sales");
  assert.equal(aiAgentRunOnly(own, "sales"), own);
  for (const status of ["missing", "denied", "unavailable", "not_ready"]) assert.deepEqual(aiAgentRunOnly({ status }, "sales"), { status });
});

/* ---------------------------------------- рантайм: агент самой записи (запуска, черновика) против агентов роли */

/** Так база отвечает на чужого агента. */
const REFUSED = { error: { code: "42501", message: "ai_agent_forbidden" } };
const RUN = uuid(700);
const DRAFT = uuid(710);
const REQUEST = uuid(720);
/** Сотрудник для рантайма: снимок роли (права и назначения выше) и то, что рантайм кладёт в вызовы базы. */
const person = (role, n) => ({
  authUserId: uuid(600 + n), profileId: uuid(620 + n), membershipId: uuid(640 + n), organizationId: ORG, platformAccessVersion: 1,
  displayName: `Сотрудник синтетический ${n}`, email: `staff-${n}@example.test`, ...role,
});
const SALES_PERSON = person(SALESPERSON, 1);
const CURATOR_CHINA = person(CURATOR_CN, 2);
const PREVIEW_SALES = person({ ...ADMIN, presentationRole: "sales" }, 3);
const PREVIEW_ADMISSIONS = person({ ...ADMIN, presentationRole: "admissions" }, 6);
const ADMIN_PERSON = person(ADMIN, 4);

/** Запуск `RUN`: по умолчанию поручение продажника `SALES_PERSON` (его членство — автор, как пишет миграция 391). */
const runOf = (agentKey, over = {}) => ({
  id: RUN, agentKey, status: "completed", triggerKind: "command", startedAt: "2026-11-29T09:00:00.000Z", endedAt: "2026-11-29T09:01:00.000Z",
  durationSeconds: 60, promptPreview: "Поручение синтетическое", summary: "Итог синтетический", errorCode: null, errorMessage: null,
  model: "claude-sonnet-5-5", agentVersion: 1, sessionId: "sesn_role_1", inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costCents: 0,
  sendAuthority: false, startedByName: "Сотрудник синтетический 1", startedByMembershipId: uuid(641), actionsCount: 0, draftsCount: 0, ...over,
});

/**
 * Подставные база сотрудника, service и Claude: запуск `RUN` и черновик `DRAFT` агента `agentKey`; все вызовы записываются.
 * `foreign` — агент сотруднику чужой: база отказывает в каждой его команде (421, 492).
 */
function world(agentKey, { draftRead, run, foreign = false } = {}) {
  const own = (answer) => (foreign ? () => REFUSED : answer);
  // Решение по черновику: «отклонить» и «одобрить» (481) отвечают одним и тем же черновиком кабинета.
  const decision = () => ({ data: {
    draftId: DRAFT, agentKey, channel: "portal", status: "approved", text: "Здравствуйте!", conversationId: null, studentCaseId: uuid(730), approverMembershipId: uuid(642),
  } });
  const staffRpc = fakeRpc({
    ai_agents_run_get_v1: own(() => ({ data: { run: runOf(agentKey, run), actions: [], drafts: [] } })),
    ai_agents_run_authorize_v1: own(() => ({ data: {
      agentKey, title: "Агент синтетический", enabled: true, autoSend: false, model: "claude-sonnet-5-5", runBudgetUsd: 5, membershipId: uuid(641),
      claude: { agentId: "agent_role_1", agentVersion: 1, environmentId: "env_role_1", vaultId: "vlt_role_1" },
    } })),
    ai_agents_draft_decide_v1: own(decision),
    ai_agents_draft_approve_send_v1: own(decision),
  });
  const service = fakeRpc({
    ai_agent_runtime_draft_get_v1: draftRead ?? (() => ({ data: { id: DRAFT, agentKey, channel: "portal", status: "pending", failureCode: null } })),
    ai_agent_runtime_portal_send_v1: () => ({ data: { messageId: "m-role-1", sequenceId: 1 } }),
    ai_agent_runtime_run_reserve_v1: () => ({ data: { reserved: true, runId: RUN } }),
    ai_agent_runtime_run_update_v1: () => ({ data: { ok: true } }),
  });
  const claude = fakeClaude({
    "POST /v1/sessions": { id: "sesn_role_1", status: "running" },
    "GET /v1/sessions/sesn_role_1": { id: "sesn_role_1", status: "idle" },
    "GET /v1/sessions/sesn_role_1/events": { data: [], next_page: null },
    "POST /v1/sessions/sesn_role_1/events": { data: [] },
  });
  return { staffRpc, service, claude, deps: runtimeDeps({ claude, service }).deps };
}
/** Контекст, как его собирают действия раздела: клиент сотрудника и актор; список агентов — только в просмотре роли. */
const sectionCtx = (actor, w) => ({ staffClient: w.staffRpc.client, actor, agentKeys: aiAgentPreviewKeys(actor) ?? undefined });
const fnsOf = (rpc) => [...new Set(rpc.calls.map((call) => call.fn))];

test("рантайм: разговор, остановка, опрос и хроника запуска чужого агента — forbidden до Claude и до записи: сотруднику отказывает база, просмотру роли — приложение", async () => {
  for (const [label, actor, agents] of [
    ["продажник", SALES_PERSON, ["director", "curator-cn"]],
    ["куратор Китая", CURATOR_CHINA, ["sales", "director", "curator-my"]],
    ["просмотр роли «Продажи»", PREVIEW_SALES, ["director", "curator-cn"]],
    ["просмотр роли «Сопровождение»", PREVIEW_ADMISSIONS, ["director", "sales"]],
  ]) {
    const preview = actor.presentationRole !== null;
    for (const agentKey of agents) {
      const w = world(agentKey, { foreign: !preview });
      const ctx = sectionCtx(actor, w);
      const name = `${label} → ${agentKey}`;
      const followUp = await followUpAiAgentRun(ctx, { runId: RUN, text: "Ещё вопрос", requestId: REQUEST }, w.deps);
      const interrupt = await interruptAiAgentRun(ctx, { runId: RUN }, w.deps);
      // Просмотр роли ничего не меняет и отказан раньше; читать он может — и чтение держит то же правило.
      const writes = preview ? "preview_read_only" : "forbidden";
      assert.deepEqual([followUp.ok, followUp.code], [false, writes], `${name}: продолжение разговора`);
      assert.deepEqual([interrupt.ok, interrupt.code], [false, writes], `${name}: остановка`);
      assert.deepEqual(await pollAiAgentRun(ctx, { runId: RUN, cursor: null }, w.deps), { ok: false, code: "forbidden" }, `${name}: опрос`);
      assert.deepEqual(await loadAiAgentRunTranscript(ctx, { runId: RUN }, w.deps), { ok: false, code: "forbidden" }, `${name}: хроника`);
      assert.equal(w.claude.calls.length, 0, `${name}: Claude не вызывается`);
      assert.equal(w.service.calls.length, 0, `${name}: записи нет`);
      assert.deepEqual(fnsOf(w.staffRpc), ["ai_agents_run_get_v1"], `${name}: только чтение запуска, без права на запуск`);
    }
  }
});

test("рантайм: свой агент и администратор — прежний путь", async () => {
  const sales = world("sales");
  const ctx = sectionCtx(SALES_PERSON, sales);
  assert.deepEqual(await followUpAiAgentRun(ctx, { runId: RUN, text: "Ещё вопрос", requestId: REQUEST }, sales.deps), { ok: true });
  assert.equal(sales.staffRpc.called("ai_agents_run_authorize_v1")[0].args.p_key, "sales", "право на запуск по-прежнему решает база");
  assert.deepEqual(await interruptAiAgentRun(ctx, { runId: RUN }, sales.deps), { ok: true });
  const polled = await pollAiAgentRun(ctx, { runId: RUN, cursor: null }, sales.deps);
  assert.deepEqual([polled.ok, polled.poll?.run.agentKey], [true, "sales"]);
  assert.deepEqual(await loadAiAgentRunTranscript(ctx, { runId: RUN }, sales.deps), { ok: true, events: [], truncated: false });

  const director = world("director");
  assert.deepEqual(await followUpAiAgentRun(sectionCtx(ADMIN_PERSON, director), { runId: RUN, text: "Ещё вопрос", requestId: REQUEST }, director.deps), { ok: true }, "администратор — любой агент");
});

/** Второй продажник: тот же агент роли, но поручение не его. */
const OTHER_SALES_PERSON = person(SALESPERSON, 5);
const NO_AUTHOR = { triggerKind: "website_lead", startedByName: null, startedByMembershipId: null };
const OWNER_ONLY = "Остановить или продолжить поручение могут только его автор и администратор";

test("рантайм: остановить и продолжить поручение могут только его автор и администратор; запуск без автора — только администратор (решение владельца 05.12.2026)", async () => {
  for (const [label, actor, run, allowed] of [
    ["автор", SALES_PERSON, {}, true],
    ["другой продажник, тот же агент", OTHER_SALES_PERSON, {}, false],
    ["администратор, чужое поручение", ADMIN_PERSON, {}, true],
    ["продажник, запуск по заявке с сайта", SALES_PERSON, NO_AUTHOR, false],
    ["администратор, запуск по заявке с сайта", ADMIN_PERSON, NO_AUTHOR, true],
  ]) {
    const talk = world("sales", { run });
    const followUp = await followUpAiAgentRun(sectionCtx(actor, talk), { runId: RUN, text: "Ещё вопрос", requestId: REQUEST }, talk.deps);
    const stop = world("sales", { run });
    const interrupt = await interruptAiAgentRun(sectionCtx(actor, stop), { runId: RUN }, stop.deps);
    if (allowed) {
      assert.deepEqual([followUp, interrupt], [{ ok: true }, { ok: true }], label);
      assert.deepEqual(stop.claude.callsFor("POST", "/v1/sessions/sesn_role_1/events")[0].body, { events: [{ type: "user.interrupt" }] }, `${label}: остановка ушла в сессию`);
      continue;
    }
    for (const [what, result, w] of [["продолжение", followUp, talk], ["остановка", interrupt, stop]]) {
      assert.deepEqual(result, { ok: false, code: "not_run_owner", message: OWNER_ONLY }, `${label}: ${what}`);
      assert.equal(w.claude.calls.length, 0, `${label}: ${what} — Claude не вызывается`);
      assert.equal(w.service.calls.length, 0, `${label}: ${what} — записи нет`);
      assert.deepEqual(fnsOf(w.staffRpc), ["ai_agents_run_get_v1"], `${label}: ${what} — только чтение запуска`);
    }
  }
});

test("действия раздела: чужое поручение — понятный отказ словами, без Claude", async () => {
  const actions = await sectionActions();
  const words = aiAgentsErrorCopy("not_run_owner");
  assert.equal(words, `${OWNER_ONLY}.`);
  const w = world("sales");
  const outcomes = await asStaff(OTHER_SALES_PERSON, w, async () => ({
    followUp: await actions.followUpAiAgentRunAction(AI_AGENTS_IDLE, formOf({ request_id: REQUEST, run_id: RUN, text: "Ещё вопрос" })),
    interrupt: await actions.interruptAiAgentRunAction(RUN),
    poll: await actions.pollAiAgentRunAction(RUN, null),
  }));
  assert.deepEqual(outcomes.followUp, { status: "failed", code: "not_run_owner", message: words, requestId: REQUEST });
  assert.deepEqual(outcomes.interrupt, { ok: false, code: "not_run_owner", message: words });
  assert.equal(outcomes.poll.ok, true, "читать чужой запуск своего агента по-прежнему можно");
  assert.equal(w.claude.callsFor("POST", "/v1/sessions/sesn_role_1/events").length, 0);
});

test("рантайм: поручение чужому агенту — отказ базы до Claude и записи; своему — прежний путь", async () => {
  const w = world("director", { foreign: true });
  const refused = await startAiAgentRun(sectionCtx(SALES_PERSON, w), { key: "director", text: "Покажи отчёт", sendAuthority: false, requestId: REQUEST }, w.deps);
  assert.deepEqual([refused.ok, refused.code], [false, "forbidden"]);
  assert.deepEqual(fnsOf(w.staffRpc), ["ai_agents_run_authorize_v1"]);
  assert.equal(w.service.calls.length + w.claude.calls.length, 0);
  const own = world("sales");
  assert.deepEqual(await startAiAgentRun(sectionCtx(SALES_PERSON, own), { key: "sales", text: "Покажи отчёт", sendAuthority: false, requestId: REQUEST }, own.deps), { ok: true, runId: RUN });
});

const DECISIONS = [
  ["одобрить", { decision: "approve" }, "ai_agents_draft_approve_send_v1"],
  ["одобрить с правкой", { decision: "approve", editedText: "Здравствуйте! Текст поправлен." }, "ai_agents_draft_approve_send_v1"],
  ["отклонить", { decision: "discard" }, "ai_agents_draft_decide_v1"],
];

test("рантайм: решение по черновику чужого агента — отказ базы, до отправки", async () => {
  for (const [label, actor, agentKey] of [["куратор Китая", CURATOR_CHINA, "curator-my"], ["продажник", SALES_PERSON, "curator-cn"]]) {
    for (const [what, input, fn] of DECISIONS) {
      const w = world(agentKey, { foreign: true });
      const result = await decideAiAgentDraft(sectionCtx(actor, w), { draftId: DRAFT, requestId: REQUEST, ...input }, w.deps);
      const name = `${label} → ${agentKey}: ${what}`;
      assert.deepEqual([result.ok, result.code], [false, "forbidden"], name);
      assert.deepEqual(fnsOf(w.staffRpc), [fn], `${name}: отказала база`);
      assert.equal(w.service.calls.length, 0, `${name}: отправки нет`);
    }
  }
});

/** Контекст с более узким списком агентов, чем у базы (так ходят кнопки карточки дела). */
const listCtx = (actor, w, agentKeys) => ({ staffClient: w.staffRpc.client, actor, agentKeys });

test("рантайм: контекст со списком агентов — черновик агента не из списка отказан по самому черновику, до решения и до отправки", async () => {
  for (const agentKey of ["sales", "director", "curator-my"]) {
    for (const [what, input] of DECISIONS) {
      const w = world(agentKey);
      const result = await decideAiAgentDraft(listCtx(CURATOR_CHINA, w, ["curator-cn"]), { draftId: DRAFT, requestId: REQUEST, ...input }, w.deps);
      const name = `${agentKey}: ${what}`;
      assert.deepEqual([result.ok, result.code], [false, "forbidden"], name);
      assert.deepEqual(fnsOf(w.service), ["ai_agent_runtime_draft_get_v1"], `${name}: только чтение черновика, отправки нет`);
      assert.deepEqual(w.service.called("ai_agent_runtime_draft_get_v1")[0].args, { p_organization_id: ORG, p_draft_id: DRAFT });
      assert.equal(w.staffRpc.calls.length, 0, `${name}: решения в базе нет`);
    }
  }
  // Агент черновика неизвестен — тоже отказ: правило не угадывает.
  const odd = world("sales", { draftRead: () => ({ data: { id: DRAFT, agentKey: "nobody", channel: "portal", status: "pending" } }) });
  assert.equal((await decideAiAgentDraft(listCtx(CURATOR_CHINA, odd, ["curator-cn"]), { draftId: DRAFT, decision: "discard", requestId: REQUEST }, odd.deps)).code, "forbidden");
  // Своего агента — решение и отправка, как прежде.
  const own = world("curator-cn");
  assert.deepEqual(await decideAiAgentDraft(listCtx(CURATOR_CHINA, own, ["curator-cn"]), { draftId: DRAFT, decision: "approve", requestId: REQUEST }, own.deps), { ok: true, status: "sent", failureCode: null });
  assert.equal(own.staffRpc.called("ai_agents_draft_approve_send_v1").length, 1);
  // Черновик не прочитался (нет такого, база недоступна) — решения нет: неизвестно, чей он.
  for (const error of [{ code: "P0002", message: "ai_agent_draft_not_found" }, { code: "XX000", message: "db" }]) {
    const broken = world("curator-cn", { draftRead: () => ({ error }) });
    const result = await decideAiAgentDraft(listCtx(CURATOR_CHINA, broken, ["curator-cn"]), { draftId: DRAFT, decision: "discard", requestId: REQUEST }, broken.deps);
    assert.deepEqual([result.ok, result.code], [false, "unavailable"], error.code);
    assert.equal(broken.staffRpc.calls.length, 0, `${error.code}: решения в базе нет`);
  }
  // Без списка — сразу решение базы, лишнего чтения нет.
  const plain = world("sales");
  assert.deepEqual(await decideAiAgentDraft({ staffClient: plain.staffRpc.client, actor: CURATOR_CHINA }, { draftId: DRAFT, decision: "discard", requestId: REQUEST }, plain.deps), { ok: true, status: "discarded", failureCode: null });
  assert.equal(plain.service.calls.length, 0);
});

/* ------------------------------------- настоящие серверные действия раздела (подменены только границы) */

const ROOT = fileURLToPath(new URL("../", import.meta.url));
/** Вход сотрудника, клиент базы сотрудника, service-клиент и кеш Next — подставные; чтения, действия и рантайм — настоящие. */
const BOUNDARIES = {
  "next-cache": "export function revalidatePath() {}",
  "platform-auth": "export async function resolvePlatformActor() { return { status: \"authenticated\", actor: globalThis.__aia.actor }; }",
  "supabase-server": "export async function createSupabaseServerClient() { return globalThis.__aia.staff.client; }",
  "service-config": "export function getPlatformSupabaseBackendConfig() { return {}; }",
  "service-client": "export function createPlatformSupabaseServiceClient() { return globalThis.__aia.service.client; }",
};
const modules = new Map();
const sectionActions = () => moduleOf("src/lib/platform-ai-agents-actions.ts");
const caseCardActions = () => moduleOf("src/lib/platform-agent-suggestions-actions.ts");
async function moduleOf(file) {
  if (modules.has(file)) return modules.get(file);
  const dir = mkdtempSync(join(tmpdir(), "aia-role-actions-"));
  try {
    writeFileSync(join(dir, "entry.ts"), `export * from ${JSON.stringify(join(ROOT, file))};`);
    const outfile = join(dir, "out.cjs");
    await build({
      entryPoints: [join(dir, "entry.ts")], outfile, bundle: true, platform: "node", format: "cjs", tsconfig: join(ROOT, "tsconfig.json"),
      absWorkingDir: ROOT, nodePaths: [join(ROOT, "node_modules")], logLevel: "silent",
      plugins: [{
        name: "aia-role-actions",
        setup(b) {
          b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
          b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "", loader: "js" }));
          const boundary = (filter, name) => b.onResolve({ filter }, () => ({ path: name, namespace: "aia-boundary" }));
          boundary(/^next\/cache$/, "next-cache");
          boundary(/(^|\/)platform-auth(\.ts)?$/, "platform-auth");
          boundary(/(^|\/)supabase\/server(\.ts)?$/, "supabase-server");
          boundary(/platform-supabase-backend-config(\.ts)?$/, "service-config");
          boundary(/platform-supabase-service-client(\.ts)?$/, "service-client");
          b.onLoad({ filter: /.*/, namespace: "aia-boundary" }, (args) => ({ contents: BOUNDARIES[args.path], loader: "js" }));
        },
      }],
    });
    const loaded = createRequire(join(ROOT, "package.json"))(outfile);
    modules.set(file, loaded);
    return loaded;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Один вызов действий от имени `actor` в мире `w`: ключ Claude (тестовый) и fetch Claude подставлены только на время вызова. */
async function asStaff(actor, w, call) {
  const key = process.env.EVO_ANTHROPIC_API_KEY;
  const fetch = globalThis.fetch;
  globalThis.__aia = { actor, staff: w.staffRpc, service: w.service };
  process.env.EVO_ANTHROPIC_API_KEY = CLAUDE_TEST_KEY;
  globalThis.fetch = w.claude.fetch;
  try {
    return await call();
  } finally {
    if (key === undefined) delete process.env.EVO_ANTHROPIC_API_KEY; else process.env.EVO_ANTHROPIC_API_KEY = key;
    globalThis.fetch = fetch;
    delete globalThis.__aia;
  }
}
const formOf = (fields) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return form;
};

test("действия раздела с чужим агентом — «Нет права на это действие.»: отказывает база, до Claude, решения и отправки", async () => {
  const actions = await sectionActions();
  const forbidden = aiAgentsErrorCopy("forbidden");
  const refused = { status: "failed", code: "forbidden", message: forbidden, requestId: REQUEST };
  for (const [label, actor, agentKey] of [
    ["продажник → Директор", SALES_PERSON, "director"], ["продажник → Куратор Китай", SALES_PERSON, "curator-cn"],
    ["куратор Китая → Продажи", CURATOR_CHINA, "sales"], ["куратор Китая → Куратор Малайзия", CURATOR_CHINA, "curator-my"],
  ]) {
    const w = world(agentKey, { foreign: true });
    const outcomes = await asStaff(actor, w, async () => ({
      start: await actions.startAiAgentRunAction(AI_AGENTS_IDLE, formOf({ request_id: REQUEST, key: agentKey, text: "Покажи отчёт", send_authority: "0" })),
      followUp: await actions.followUpAiAgentRunAction(AI_AGENTS_IDLE, formOf({ request_id: REQUEST, run_id: RUN, text: "Ещё вопрос" })),
      interrupt: await actions.interruptAiAgentRunAction(RUN),
      poll: await actions.pollAiAgentRunAction(RUN, null),
      transcript: await actions.loadAiAgentRunTranscriptAction(RUN),
      approve: await actions.decideAiAgentDraftAction(AI_AGENTS_IDLE, formOf({ request_id: REQUEST, draft_id: DRAFT, decision: "approve", edited_text: "" })),
      edit: await actions.decideAiAgentDraftAction(AI_AGENTS_IDLE, formOf({ request_id: REQUEST, draft_id: DRAFT, decision: "approve", edited_text: "Здравствуйте! Текст поправлен." })),
      discard: await actions.decideAiAgentDraftAction(AI_AGENTS_IDLE, formOf({ request_id: REQUEST, draft_id: DRAFT, decision: "discard", edited_text: "" })),
    }));
    for (const name of ["start", "followUp", "approve", "edit", "discard"]) assert.deepEqual(outcomes[name], refused, `${label}: ${name}`);
    assert.deepEqual(outcomes.interrupt, { ok: false, code: "forbidden", message: forbidden }, `${label}: остановка`);
    assert.deepEqual(outcomes.poll, { ok: false, code: "forbidden" }, `${label}: опрос`);
    assert.deepEqual(outcomes.transcript, { ok: false, code: "forbidden" }, `${label}: хроника`);
    assert.equal(w.claude.calls.length, 0, `${label}: Claude не вызывается`);
    assert.equal(w.service.calls.length, 0, `${label}: ни записи, ни отправки`);
  }
  // Просмотр роли «Продажи»: запись отказана раньше, а чтение чужого агента держит то же правило.
  const preview = world("curator-cn");
  const seen = await asStaff(PREVIEW_SALES, preview, async () => ({
    followUp: await actions.followUpAiAgentRunAction(AI_AGENTS_IDLE, formOf({ request_id: REQUEST, run_id: RUN, text: "Ещё вопрос" })),
    poll: await actions.pollAiAgentRunAction(RUN, null),
    transcript: await actions.loadAiAgentRunTranscriptAction(RUN),
  }));
  assert.equal(seen.followUp.code, "preview_read_only");
  assert.deepEqual([seen.poll, seen.transcript], [{ ok: false, code: "forbidden" }, { ok: false, code: "forbidden" }]);
  assert.equal(preview.claude.calls.length, 0);
});

test("действия раздела: свой агент — прежний путь (опрос, хроника, решение по черновику)", async () => {
  const actions = await sectionActions();
  const own = world("sales");
  const mine = await asStaff(SALES_PERSON, own, async () => ({
    poll: await actions.pollAiAgentRunAction(RUN, null),
    transcript: await actions.loadAiAgentRunTranscriptAction(RUN),
    discard: await actions.decideAiAgentDraftAction(AI_AGENTS_IDLE, formOf({ request_id: REQUEST, draft_id: DRAFT, decision: "discard", edited_text: "" })),
  }));
  assert.deepEqual([mine.poll.ok, mine.poll.poll?.run.agentKey], [true, "sales"]);
  assert.deepEqual(mine.transcript, { ok: true, events: [], truncated: false });
  assert.deepEqual([mine.discard.status, mine.discard.message, mine.discard.draftStatus], ["saved", "Черновик отклонён.", "discarded"]);
  assert.equal(own.staffRpc.called("ai_agents_draft_decide_v1").length, 1);
});

/* ---------------------------------- кнопки карточки дела: агентов выбирает дело, но контекст несёт только агентов-кураторов */

test("кнопки карточки дела: опрос «Агент думает…» отказан для запуска не куратора (Директор, Продажи) и без права записи шага дела; свой куратор — как прежде", async () => {
  assert.deepEqual([...AI_AGENTS_CURATOR_KEYS], CURATORS, "агенты-кураторы — в порядке каталога, без «Продаж» и «Директора»");
  const actions = await caseCardActions();
  const poll = (actor, agentKey) => {
    const w = world(agentKey);
    return asStaff(actor, w, () => actions.pollAgentWorkAction(RUN)).then((state) => ({ state, w }));
  };
  // Куратор Китая (шаг дела он писать вправе) опрашивает чужой по роли запуск: Директор, Продажи — «нет», только чтение запуска, Claude не вызывается.
  for (const agentKey of ["director", "sales"]) {
    const { state, w } = await poll(CURATOR_CHINA, agentKey);
    assert.deepEqual(state, { state: "unavailable" }, `куратор → ${agentKey}`);
    assert.deepEqual(fnsOf(w.staffRpc), ["ai_agents_run_get_v1"], `куратор → ${agentKey}: из базы — только чтение запуска`);
    assert.equal(w.claude.calls.length, 0, `куратор → ${agentKey}: Claude не вызывается`);
  }
  // Продажник шага дела писать не вправе: опроса нет и для запуска своего агента — кнопок карточки дела у него нет; базы не касаемся вовсе.
  for (const agentKey of ["sales", "curator-cn", "director"]) {
    const { state, w } = await poll(SALES_PERSON, agentKey);
    assert.deepEqual(state, { state: "unavailable" }, `продажник → ${agentKey}`);
    assert.equal(w.staffRpc.calls.length + w.claude.calls.length, 0, `продажник → ${agentKey}: ни базы, ни Claude`);
  }
  // Свой куратор — прежний путь: запуск прочитан, опрос дошёл до конца.
  const own = await poll(CURATOR_CHINA, "curator-cn");
  assert.deepEqual(own.state, { state: "done" }, "куратор → свой запуск");
  assert.deepEqual(fnsOf(own.w.staffRpc), ["ai_agents_run_get_v1"]);
  // Администратор: все запуски агентов-кураторов, но не Директора (его запуск — через хаб).
  assert.deepEqual((await poll(ADMIN_PERSON, "curator-my")).state, { state: "done" });
  assert.deepEqual((await poll(ADMIN_PERSON, "director")).state, { state: "unavailable" }, "кнопки дела Директору не поручают — и опроса его запусков через них нет");
  // Опрос чужого запуска не выдаёт ни слов ошибки, ни состояния: у запуска Директора с ошибкой куратор не видит даже её текста.
  const failed = world("director");
  failed.staffRpc.client.schema = ((original) => (name) => {
    const api = original(name);
    return { rpc: (fn, args) => (fn === "ai_agents_run_get_v1" ? Promise.resolve({ data: { run: { ...runOf("director"), status: "failed", errorCode: "mcp_unreachable", errorMessage: "секрет сбоя" }, actions: [], drafts: [] }, error: null }) : api.rpc(fn, args)) };
  })(failed.staffRpc.client.schema.bind(failed.staffRpc.client));
  assert.deepEqual(await asStaff(CURATOR_CHINA, failed, () => actions.pollAgentWorkAction(RUN)), { state: "unavailable" });

  // Запуск по кнопке: контекст несёт агентов-кураторов (агента выбирает дело — только куратор), и опрос тоже; контекста без агентов в действиях нет.
  const source = read("src/lib/platform-agent-suggestions-actions.ts");
  assert.equal((source.match(/createSupabaseServerClient\(\)/gu) ?? []).length, 2, "контекста два: запуск и опрос");
  assert.equal((source.match(/staffClient: await createSupabaseServerClient\(\), actor(?:: result\.actor)?, agentKeys: AI_AGENTS_CURATOR_KEYS \}/gu) ?? []).length, 2, "и оба — с агентами-кураторами");
  assert.match(source, /if \(result\.status !== "authenticated" \|\| !staffCan\(result\.actor, "admissions\.write"\)\) return \{ state: "unavailable" \};/u, "опрос — тех же держателей, что запуск");
  const start = world("curator-cn");
  const started = await asStaff(CURATOR_CHINA, start, () => actions.requestAgentWorkAction({}, formOf({ student_case_id: uuid(740), kind: "next_step", request_id: REQUEST })));
  // Дело перечитывает база (`agent_case_target_v1` в подставной базе нет): отказ дела — слово, а не падение; Claude не вызван.
  assert.equal(started.status, "failed");
  assert.equal(start.claude.calls.length, 0);
});

/* ---------------------------------- общий выключатель всех агентов (владелец 28.12.2026, миграция 496) */

/** Мир выключателя: база сотрудника отвечает только про него. */
const powered = (handlers) => ({ staffRpc: fakeRpc(handlers), service: fakeRpc(), claude: fakeClaude() });

test("выключатель переключает только администратор вне «Смотреть как»; несогласный ответ базы — не «сохранено»", async () => {
  const actions = await sectionActions();
  const set = (actor, w, off) => asStaff(actor, w, () => actions.setAiAgentsPowerAction(AI_AGENTS_IDLE, formOf({ request_id: REQUEST, off })));
  const obeys = () => powered({ ai_agents_power_set_v1: ({ p_off: off }) => ({ data: { off, canSwitch: true } }) });

  const admin = obeys();
  assert.deepEqual([(await set(ADMIN_PERSON, admin, "true")).status, (await set(ADMIN_PERSON, admin, "false")).status], ["saved", "saved"]);
  assert.deepEqual(admin.staffRpc.called("ai_agents_power_set_v1").map((call) => call.args.p_off), [true, false]);

  for (const [actor, code] of [[SALES_PERSON, "forbidden"], [CURATOR_CHINA, "forbidden"], [PREVIEW_SALES, "preview_read_only"]]) {
    const w = obeys();
    const answer = await set(actor, w, "true");
    assert.deepEqual([answer.status, answer.code], ["failed", code]);
    assert.equal(w.staffRpc.calls.length, 0, "база не спрашивается");
  }
  const odd = obeys();
  assert.equal((await set(ADMIN_PERSON, odd, "maybe")).code, "invalid_input");
  assert.equal(odd.staffRpc.calls.length, 0);
  // База ответила другим значением или не тем — не говорим «сохранено».
  const stubborn = powered({ ai_agents_power_set_v1: () => ({ data: { off: false, canSwitch: true } }) });
  assert.equal((await set(ADMIN_PERSON, stubborn, "true")).status, "failed");
});

test("«Включён» в списке агентов: действие само берёт текущую версию настроек и меняет только enabled; не администратор — отказ без записи", async () => {
  const actions = await sectionActions();
  const fixtures = createRequire(import.meta.url)("./e2e/ai-agents-next-fixtures.cjs").makeFixtures(AI_AGENT_CATALOG);
  const sales = fixtures.detail("sales");
  const saving = () => powered({
    // Агента ещё нет в Claude — после выключения отправлять нечего.
    ai_agents_get_v1: () => ({ data: { ...sales, configVersion: 7, sync: { ...sales.sync, claudeAgentId: null } } }),
    ai_agents_update_v1: ({ p_key: key, p_expected_version: version }) => ({ data: { key, configVersion: version + 1, changed: ["enabled"] } }),
  });
  const flip = (actor, w, fields) => asStaff(actor, w, () => actions.setAiAgentEnabledAction(AI_AGENTS_IDLE, formOf({ request_id: REQUEST, key: "sales", ...fields })));

  const admin = saving();
  assert.equal((await flip(ADMIN_PERSON, admin, { enabled: "false" })).status, "saved");
  const [write] = admin.staffRpc.called("ai_agents_update_v1");
  assert.deepEqual([write.args.p_key, write.args.p_expected_version, write.args.p_patch], ["sales", 7, { enabled: false }]);

  for (const [actor, code] of [[SALES_PERSON, "forbidden"], [CURATOR_CHINA, "forbidden"], [PREVIEW_SALES, "preview_read_only"]]) {
    const w = saving();
    const answer = await flip(actor, w, { enabled: "true" });
    assert.deepEqual([answer.status, answer.code], ["failed", code]);
    assert.equal(w.staffRpc.calls.length, 0, "база не спрашивается");
  }
  const odd = saving();
  assert.equal((await flip(ADMIN_PERSON, odd, { enabled: "maybe" })).code, "invalid_input");
  assert.equal(odd.staffRpc.calls.length, 0);
});

test("новый бюджет запуска «Партнёров» сразу уходит в Claude (расписание держит свой бюджет), у остальных агентов — нет", async () => {
  const actions = await sectionActions();
  const fixtures = createRequire(import.meta.url)("./e2e/ai-agents-next-fixtures.cjs").makeFixtures(AI_AGENT_CATALOG);
  const save = async (key) => {
    const detail = fixtures.detail(key);
    const w = powered({
      ai_agents_get_v1: () => ({ data: { ...detail, sync: { ...detail.sync, claudeAgentId: "agent_role00001" } } }),
      ai_agents_update_v1: () => ({ data: { key, configVersion: 8, changed: ["runBudgetUsd"] } }),
    });
    const answer = await asStaff(ADMIN_PERSON, w, () => actions.updateAiAgentAction(AI_AGENTS_IDLE,
      formOf({ request_id: REQUEST, key, expected_version: "7", patch: JSON.stringify({ runBudgetUsd: 1 }) })));
    return { answer, synced: w.service.called("ai_agent_runtime_sync_claim_v1").length > 0 };
  };

  const other = await save("sales");
  assert.deepEqual([other.answer.status, other.answer.message, other.synced], ["saved", "Сохранено.", false]);
  const partners = await save("b2b");
  assert.equal(partners.answer.status, "saved");
  assert.equal(partners.synced, true, "после записи идёт отправка настроек в Claude");
});

test("окно помощника у чата: пока агенты выключены, его видит только администратор", async () => {
  const { readInboxAssistantConfig } = await moduleOf("src/lib/server/inbox-assistant.ts");
  const off = (canSwitch) => powered({ ai_agents_power_v1: () => ({ data: { off: true, canSwitch } }) });
  const on = powered({ ai_agents_power_v1: () => ({ data: { off: false, canSwitch: false } }) });
  const config = (actor, w) => asStaff(actor, w, () => readInboxAssistantConfig(actor));

  assert.equal(await config(SALES_PERSON, off(false)), null);
  assert.notEqual(await config(ADMIN_PERSON, off(true)), null);
  assert.notEqual(await config(SALES_PERSON, on), null);
});
