// «ИИ-агенты»: каждая роль видит и поручает только своим агентам (решение владельца 27.11.2026, повторено 29.11.2026).
// Один помощник в приложении (`src/lib/server/ai-agents/agent-access.ts`) решает по живому снимку сотрудника: системная роль,
// права и области назначений. Правило держат хаб, страница агента (и её `?run=`), поручение и каждое действие по id запуска
// или черновика: разговор, остановка, опрос, хроника, решение по черновику; кнопки карточки дела — только агентов-кураторов.
// То же правило держит и база (миграция 421; сверка слоёв — tests/ai-agents-role-scope-sql.test.mjs): эти тесты проверяют
// приложение. Сотрудники, права, назначения, запуски и черновики здесь
// выдуманы; база, Claude и service — подставные (tests/ai-agents-fakes.mjs).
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

import { AI_AGENT_CATALOG, AI_AGENT_KEYS } from "../src/lib/ai-agents/contract.ts";
import {
  AI_AGENTS_CURATOR_KEYS,
  AI_AGENTS_CURATOR_PERMISSIONS,
  AI_AGENTS_SALES_PERMISSION,
  aiAgentAllowedFor,
  aiAgentKeysFor,
  aiAgentsAccess,
} from "../src/lib/server/ai-agents/agent-access.ts";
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

// Наборы прав повторяют шаблоны миграции 173 (Sales, Admissions) в главном: что различает роли, а что есть у обеих.
const SALES_KEYS = ["ai.agent.use", "lead.read", AI_AGENTS_SALES_PERMISSION, "client.read", "case.read.summary", "sales.register.read", "sales.register.manage"];
const CURATOR_KEYS = ["ai.agent.use", "lead.read", "client.read", "case.read.full", "case.read.summary", "profile.read.full", "document.read.full", "task.manage"];
const CURATORS = ["curator-cn", "curator-my", "curator-eu", "curator-ae", "curator-tr"];

const ADMIN = { systemRole: "admin", presentationRole: null, permissionKeys: [], assignments: [] };
const SALESPERSON = staff(SALES_KEYS);
const SALES_MANAGER = staff([...SALES_KEYS, "lead.sales.owner.assign"], [assignment(2, "department", uuid(900))]);
const CURATOR_CN = staff(CURATOR_KEYS, [assignment(3, "direction", "CN")]);
const CURATOR_CN_MY = staff(CURATOR_KEYS, [assignment(4, "direction", "MY"), assignment(5, "direction", "CN")]);
const CURATOR_EUROPE = staff(CURATOR_KEYS, [assignment(6, "direction", "EUROPE")]);
const CURATOR_OWN = staff(CURATOR_KEYS);
const ADMISSIONS_MANAGER = staff([...CURATOR_KEYS, "case.curator.assign"], [assignment(7, "department", uuid(901))]);

test("владелец и администратор видят всех семь агентов, в том числе «Директор / Аналитик», в порядке каталога", () => {
  assert.deepEqual(aiAgentsAccess(ADMIN), { keys: AI_AGENT_KEYS, curators: "all" });
  assert.deepEqual(aiAgentKeysFor(ADMIN), AI_AGENT_CATALOG.map((entry) => entry.key));
  for (const key of AI_AGENT_KEYS) assert.equal(aiAgentAllowedFor(ADMIN, key), true, key);
});

test("продажник видит только «Продажи (Closer)» — и рядовой, и руководитель отдела продаж", () => {
  for (const [name, actor] of [["продажник", SALESPERSON], ["руководитель продаж", SALES_MANAGER]]) {
    assert.deepEqual(aiAgentsAccess(actor), { keys: ["sales"], curators: "none" }, name);
    assert.equal(aiAgentAllowedFor(actor, "director"), false, `${name}: не «Директор»`);
    for (const key of CURATORS) assert.equal(aiAgentAllowedFor(actor, key), false, `${name}: не ${key}`);
  }
});

test("куратор видит только своего агента-куратора по направлению назначения; никогда «Продажи» и «Директора»", () => {
  assert.deepEqual(aiAgentsAccess(CURATOR_CN), { keys: ["curator-cn"], curators: "directions" });
  assert.deepEqual(aiAgentsAccess(CURATOR_CN_MY), { keys: ["curator-cn", "curator-my"], curators: "directions" }, "два направления — два агента, порядок каталога");
  assert.deepEqual(aiAgentKeysFor(CURATOR_EUROPE), ["curator-eu"], "EUROPE — «Куратор Европа»");
  for (const actor of [CURATOR_CN, CURATOR_CN_MY, CURATOR_EUROPE, CURATOR_OWN, ADMISSIONS_MANAGER]) {
    assert.equal(aiAgentAllowedFor(actor, "sales"), false);
    assert.equal(aiAgentAllowedFor(actor, "director"), false);
  }
  assert.equal(aiAgentAllowedFor(CURATOR_CN, "curator-my"), false, "чужая страна закрыта");
});

test("направления в назначениях нет (свои дела, весь отдел) — запасное правило: все агенты-кураторы, без «Продаж» и «Директора»", () => {
  assert.deepEqual(aiAgentsAccess(CURATOR_OWN), { keys: CURATORS, curators: "all" });
  assert.deepEqual(aiAgentsAccess(ADMISSIONS_MANAGER), { keys: CURATORS, curators: "all" });
  // Полного просмотра анкеты без дела тоже достаточно: оба права — права куратора.
  assert.deepEqual(aiAgentKeysFor(staff(["ai.agent.use", "profile.read.full"])), CURATORS);
  assert.deepEqual([...AI_AGENTS_CURATOR_PERMISSIONS].sort(), ["case.read.full", "profile.read.full"]);
});

test("обе роли у одного человека — агенты обеих; права без роли и «лиды на чтение» агентов не дают", () => {
  assert.deepEqual(aiAgentKeysFor(staff([...SALES_KEYS, ...CURATOR_KEYS], [assignment(8, "direction", "MY")])), ["sales", "curator-my"]);
  for (const [name, keys] of [
    ["только право раздела", ["ai.agent.use"]],
    ["управление агентами без роли", ["ai.agent.use", "ai.agent.manage"]],
    ["просмотр лидов есть у обеих ролей", ["ai.agent.use", "lead.read", "client.read", "case.read.summary"]],
    ["бухгалтер", ["ai.agent.use", "finance.read.full", "finance.manage", "sales.register.read", "sales.register.manage"]],
  ]) assert.deepEqual(aiAgentsAccess(staff(keys)), { keys: [], curators: "none" }, name);
  // Направление у назначения продажника не делает его куратором.
  assert.deepEqual(aiAgentKeysFor(staff(SALES_KEYS, [assignment(9, "direction", "CN")])), ["sales"]);
  // Сотрудник «Директора» не получает ни при каких правах: его видят только владелец и администратор.
  const everything = staff([...SALES_KEYS, ...CURATOR_KEYS, "ai.agent.manage", "case.curator.assign", "lead.sales.owner.assign"], []);
  assert.equal(aiAgentAllowedFor(everything, "director"), false);
});

test("просмотр роли администратором — сама роль: «Продажи» — агент продаж, «Сопровождение» — агенты-кураторы", () => {
  // Права и назначения в снимке — администратора; показанная роль их не наследует.
  const preview = (presentationRole) => ({ ...ADMIN, presentationRole, permissionKeys: [...SALES_KEYS, ...CURATOR_KEYS], assignments: [assignment(10, "direction", "CN")] });
  assert.deepEqual(aiAgentsAccess(preview("sales")), { keys: ["sales"], curators: "none" });
  assert.deepEqual(aiAgentsAccess(preview("admissions")), { keys: CURATORS, curators: "all" }, "у роли нет человека и направления");
  assert.equal(aiAgentAllowedFor(preview("sales"), "director"), false);
  assert.equal(aiAgentAllowedFor(preview("admissions"), "director"), false);
});

test("список хаба роли: только разрешённые агенты, сводка за 7 дней — суммы по ним же (как у базы)", () => {
  const stats = (runs7d, costCents7d, draftsPending) => ({ runs7d, runsRunning: 0, failed7d: 1, actions7d: 0, costCents7d, draftsPending, lastRunAt: null, lastRunStatus: null, lastDigestAt: null, runsPerDay14: [] });
  const agents = AI_AGENT_CATALOG.map((entry, index) => ({ ...entry, enabled: index < 4, autoSend: false, model: "claude-sonnet-5-5", hasInstructionsOverride: false, sync: {}, stats: stats(10 + index, 100 * (index + 1), index) }));
  const list = { agents, org: { responsibleMembershipId: null, responsibleName: null }, summary: { enabled: 4, runs7d: 91, costCents7d: 2800, draftsPending: 21 }, canManage: false, isAdmin: false, now: "2026-11-29T10:00:00.000Z" };
  const sales = aiAgentsListOnly(list, aiAgentKeysFor(SALESPERSON));
  assert.deepEqual(sales.agents.map((agent) => agent.key), ["sales"]);
  assert.deepEqual(sales.summary, { enabled: 1, runs7d: 11, costCents7d: 200, draftsPending: 1 }, "числа шапки — только «Продаж»");
  const curator = aiAgentsListOnly(list, aiAgentKeysFor(CURATOR_CN_MY));
  assert.deepEqual(curator.agents.map((agent) => agent.key), ["curator-cn", "curator-my"]);
  assert.deepEqual(curator.summary, { enabled: 2, runs7d: 25, costCents7d: 700, draftsPending: 5 });
  assert.deepEqual(aiAgentsListOnly(list, aiAgentKeysFor(ADMIN)).summary, { enabled: 4, runs7d: 91, costCents7d: 2800, draftsPending: 21 }, "администратору — та же сводка, что у базы");
  assert.deepEqual(aiAgentsListOnly(list, []).agents, []);
  assert.equal(list.agents.length, 7, "исходный список не меняется");
});

test("помощник серверный, и правило применяют все три места: чтение хаба, страница агента (до чтений) и запуск поручения", () => {
  assert.match(read("src/lib/server/ai-agents/agent-access.ts"), /^import "server-only";/u, "из клиентского модуля не подключить");
  const source = read("src/lib/v3/ai-agents-source.ts");
  assert.match(source, /aiAgentsListOnly\(list\.data, aiAgentKeysFor\(actor\)\)/u, "хаб получает только агентов роли");
  const page = read("src/app/(staff)/ai-agents/[key]/page.tsx");
  const guard = page.indexOf("if (!aiAgentAllowedFor(actor, key)) redirect(AI_AGENTS_HUB_HREF);");
  assert.ok(guard > page.indexOf('requireV3PageActor("/ai-agents")'), "после входа сотрудника");
  for (const read_ of ["reconcileAiAgentRuns(", "readAiAgent(actor, key)"]) assert.ok(guard < page.indexOf(read_), `чужой агент уходит на хаб до ${read_}`);
  const actions = read("src/lib/platform-ai-agents-actions.ts");
  const start = actions.slice(actions.indexOf("export async function startAiAgentRunAction"), actions.indexOf("export async function followUpAiAgentRunAction"));
  assert.ok(start.indexOf('if (!aiAgentAllowedFor(access.actor, key)) return failed("forbidden", requestId);') > 0, "поручение чужому агенту — отказ");
  assert.ok(start.indexOf("aiAgentAllowedFor(access.actor, key)") < start.indexOf("startAiAgentRun(access.ctx"), "отказ до базы и Claude");
  // Действия по id запуска или черновика: контекст рантайма всегда несёт агентов роли — и у записи, и у чтения (опрос, хроника).
  assert.match(actions, /async function sectionContext\(actor: ActivePlatformActor\): Promise<AiAgentsStaffContext> \{\s*return \{ staffClient: await createSupabaseServerClient\(\), actor, agentKeys: aiAgentKeysFor\(actor\) \};\s*\}/u);
  assert.match(actions, /return \{ ok: true, actor, ctx: await sectionContext\(actor\) \};/u, "запись: authorize()");
  assert.match(actions, /pollAiAgentRun\(await sectionContext\(result\.actor\), \{ runId, cursor \}\)/u, "опрос");
  assert.match(actions, /loadAiAgentRunTranscript\(await sectionContext\(result\.actor\), \{ runId \}\)/u, "хроника");
  assert.equal((actions.match(/createSupabaseServerClient\(\)/gu) ?? []).length, 1, "контекста без агентов роли в действиях нет");
  // Страница агента: `?run=` — только запуск этого агента, до того как свойства уйдут в браузер.
  assert.match(page, /\(tab === "runs" \|\| chat\) && route\.runId \? readAiAgentRun\(actor, route\.runId\)\.then\(\(read\) => aiAgentRunOnly\(read, key\)\) : Promise\.resolve\(null\)/u);
  assert.equal((page.match(/readAiAgentRun\(/gu) ?? []).length, 1, "других чтений запуска на странице нет");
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
const ADMIN_PERSON = person(ADMIN, 4);

/** Запуск `RUN`: по умолчанию поручение продажника `SALES_PERSON` (его членство — автор, как пишет миграция 391). */
const runOf = (agentKey, over = {}) => ({
  id: RUN, agentKey, status: "completed", triggerKind: "command", startedAt: "2026-11-29T09:00:00.000Z", endedAt: "2026-11-29T09:01:00.000Z",
  durationSeconds: 60, promptPreview: "Поручение синтетическое", summary: "Итог синтетический", errorCode: null, errorMessage: null,
  model: "claude-sonnet-5-5", agentVersion: 1, sessionId: "sesn_role_1", inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costCents: 0,
  sendAuthority: false, startedByName: "Сотрудник синтетический 1", startedByMembershipId: uuid(641), actionsCount: 0, draftsCount: 0, ...over,
});

/** Подставные база сотрудника, service и Claude: запуск `RUN` и черновик `DRAFT` агента `agentKey`; все вызовы записываются. */
function world(agentKey, { draftRead, run } = {}) {
  // Решение по черновику: «отклонить» и «одобрить» (481) отвечают одним и тем же черновиком кабинета.
  const decision = () => ({ data: {
    draftId: DRAFT, agentKey, channel: "portal", status: "approved", text: "Здравствуйте!", conversationId: null, studentCaseId: uuid(730), approverMembershipId: uuid(642),
  } });
  const staffRpc = fakeRpc({
    ai_agents_run_get_v1: () => ({ data: { run: runOf(agentKey, run), actions: [], drafts: [] } }),
    ai_agents_run_authorize_v1: () => ({ data: {
      agentKey, title: "Агент синтетический", enabled: true, autoSend: false, model: "claude-sonnet-5-5", runBudgetUsd: 5, membershipId: uuid(641),
      claude: { agentId: "agent_role_1", agentVersion: 1, environmentId: "env_role_1", vaultId: "vlt_role_1" },
    } }),
    ai_agents_draft_decide_v1: decision,
    ai_agents_draft_approve_send_v1: decision,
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
/** Контекст, как его собирают действия раздела: клиент сотрудника, актор и агенты его роли. */
const roleCtx = (actor, w) => ({ staffClient: w.staffRpc.client, actor, agentKeys: aiAgentKeysFor(actor) });
const fnsOf = (rpc) => [...new Set(rpc.calls.map((call) => call.fn))];

test("рантайм: разговор, остановка, опрос и хроника запуска агента не своей роли — forbidden по агенту самого запуска, до Claude и до записи", async () => {
  for (const [label, actor, foreign] of [
    ["продажник", SALES_PERSON, ["director", "curator-cn", "curator-my"]],
    ["куратор Китая", CURATOR_CHINA, ["sales", "director", "curator-my"]],
    ["просмотр роли «Продажи»", PREVIEW_SALES, ["director", "curator-cn"]],
  ]) {
    for (const agentKey of foreign) {
      const w = world(agentKey);
      const ctx = roleCtx(actor, w);
      const name = `${label} → ${agentKey}`;
      const followUp = await followUpAiAgentRun(ctx, { runId: RUN, text: "Ещё вопрос", requestId: REQUEST }, w.deps);
      const interrupt = await interruptAiAgentRun(ctx, { runId: RUN }, w.deps);
      // Просмотр роли ничего не меняет и отказан раньше; читать он может — и чтение держит то же правило.
      const writes = actor === PREVIEW_SALES ? "preview_read_only" : "forbidden";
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

test("рантайм: свой агент и администратор — прежний путь; без агентов роли в контексте (сверка запусков — служебная) решает база, как раньше", async () => {
  const sales = world("sales");
  const ctx = roleCtx(SALES_PERSON, sales);
  assert.deepEqual(await followUpAiAgentRun(ctx, { runId: RUN, text: "Ещё вопрос", requestId: REQUEST }, sales.deps), { ok: true });
  assert.equal(sales.staffRpc.called("ai_agents_run_authorize_v1")[0].args.p_key, "sales", "право на запуск по-прежнему решает база");
  assert.deepEqual(await interruptAiAgentRun(ctx, { runId: RUN }, sales.deps), { ok: true });
  const polled = await pollAiAgentRun(ctx, { runId: RUN, cursor: null }, sales.deps);
  assert.deepEqual([polled.ok, polled.poll?.run.agentKey], [true, "sales"]);
  assert.deepEqual(await loadAiAgentRunTranscript(ctx, { runId: RUN }, sales.deps), { ok: true, events: [], truncated: false });

  const director = world("director");
  assert.deepEqual(await followUpAiAgentRun(roleCtx(ADMIN_PERSON, director), { runId: RUN, text: "Ещё вопрос", requestId: REQUEST }, director.deps), { ok: true }, "администратор — любой агент");

  // Контекст без списка агентов (сверка запусков, служебная; свои запуски она сотруднику не показывает) решает база. Кнопки карточки
  // дела («Агент думает…») так не ходят: их контекст несёт агентов-кураторов — тест «кнопки карточки дела» ниже.
  const service = world("curator-my");
  const polledService = await pollAiAgentRun({ staffClient: service.staffRpc.client, actor: CURATOR_CHINA }, { runId: RUN, cursor: null }, service.deps);
  assert.equal(polledService.ok, true);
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
    const followUp = await followUpAiAgentRun(roleCtx(actor, talk), { runId: RUN, text: "Ещё вопрос", requestId: REQUEST }, talk.deps);
    const stop = world("sales", { run });
    const interrupt = await interruptAiAgentRun(roleCtx(actor, stop), { runId: RUN }, stop.deps);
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

test("рантайм: поручение агенту не своей роли — forbidden до базы и Claude; своему — прежний путь", async () => {
  const w = world("director");
  const refused = await startAiAgentRun(roleCtx(SALES_PERSON, w), { key: "director", text: "Покажи отчёт", sendAuthority: false, requestId: REQUEST }, w.deps);
  assert.deepEqual([refused.ok, refused.code], [false, "forbidden"]);
  assert.equal(w.staffRpc.calls.length + w.service.calls.length + w.claude.calls.length, 0);
  const own = world("sales");
  assert.deepEqual(await startAiAgentRun(roleCtx(SALES_PERSON, own), { key: "sales", text: "Покажи отчёт", sendAuthority: false, requestId: REQUEST }, own.deps), { ok: true, runId: RUN });
});

test("рантайм: одобрить, одобрить с правкой и отклонить черновик агента не своей роли — forbidden по агенту черновика, до решения и до отправки", async () => {
  const decisions = [
    ["одобрить", { decision: "approve" }],
    ["одобрить с правкой", { decision: "approve", editedText: "Здравствуйте! Текст поправлен." }],
    ["отклонить", { decision: "discard" }],
  ];
  for (const [label, actor, foreign] of [["куратор Китая", CURATOR_CHINA, ["sales", "director", "curator-my"]], ["продажник", SALES_PERSON, ["curator-cn", "director"]]]) {
    for (const agentKey of foreign) {
      for (const [what, input] of decisions) {
        const w = world(agentKey);
        const result = await decideAiAgentDraft(roleCtx(actor, w), { draftId: DRAFT, requestId: REQUEST, ...input }, w.deps);
        const name = `${label} → ${agentKey}: ${what}`;
        assert.deepEqual([result.ok, result.code], [false, "forbidden"], name);
        assert.deepEqual(fnsOf(w.service), ["ai_agent_runtime_draft_get_v1"], `${name}: только чтение черновика, отправки нет`);
        assert.deepEqual(w.service.called("ai_agent_runtime_draft_get_v1")[0].args, { p_organization_id: ORG, p_draft_id: DRAFT });
        assert.equal(w.staffRpc.calls.length, 0, `${name}: решения в базе нет`);
      }
    }
  }
  // Агент черновика неизвестен — тоже отказ: правило не угадывает.
  const odd = world("sales", { draftRead: () => ({ data: { id: DRAFT, agentKey: "nobody", channel: "portal", status: "pending" } }) });
  assert.equal((await decideAiAgentDraft(roleCtx(CURATOR_CHINA, odd), { draftId: DRAFT, decision: "discard", requestId: REQUEST }, odd.deps)).code, "forbidden");
  // Своего агента — решение и отправка, как прежде.
  const own = world("curator-cn");
  assert.deepEqual(await decideAiAgentDraft(roleCtx(CURATOR_CHINA, own), { draftId: DRAFT, decision: "approve", requestId: REQUEST }, own.deps), { ok: true, status: "sent", failureCode: null });
  assert.equal(own.staffRpc.called("ai_agents_draft_approve_send_v1").length, 1);
  // Черновик не прочитался (нет такого, база недоступна) — решения нет: неизвестно, чей он.
  for (const error of [{ code: "P0002", message: "ai_agent_draft_not_found" }, { code: "XX000", message: "db" }]) {
    const broken = world("curator-cn", { draftRead: () => ({ error }) });
    const result = await decideAiAgentDraft(roleCtx(CURATOR_CHINA, broken), { draftId: DRAFT, decision: "discard", requestId: REQUEST }, broken.deps);
    assert.deepEqual([result.ok, result.code], [false, "unavailable"], error.code);
    assert.equal(broken.staffRpc.calls.length, 0, `${error.code}: решения в базе нет`);
  }
  // Без агентов роли в контексте — как прежде: сразу решение базы, лишнего чтения нет.
  const plain = world("sales");
  assert.deepEqual(await decideAiAgentDraft({ staffClient: plain.staffRpc.client, actor: CURATOR_CHINA }, { draftId: DRAFT, decision: "discard", requestId: REQUEST }, plain.deps), { ok: true, status: "discarded", failureCode: null });
  assert.equal(plain.service.calls.length, 0);
});

/* ------------------------------------- настоящие серверные действия раздела (подменены только границы) */

const ROOT = fileURLToPath(new URL("../", import.meta.url));
/** Вход сотрудника, клиент базы сотрудника, service-клиент и кеш Next — подставные; действия, рантайм и правило ролей — настоящие. */
const BOUNDARIES = {
  "next-cache": "export function revalidatePath() {}",
  "platform-auth": "export async function resolvePlatformActor() { return { status: \"authenticated\", actor: globalThis.__aia.actor }; }",
  "supabase-server": "export async function createSupabaseServerClient() { return globalThis.__aia.staff.client; }",
  "service-config": "export function getPlatformSupabaseBackendConfig() { return {}; }",
  "service-client": "export function createPlatformSupabaseServiceClient() { return globalThis.__aia.service.client; }",
};
const actionModules = new Map();
const sectionActions = () => actionsOf("src/lib/platform-ai-agents-actions.ts");
const caseCardActions = () => actionsOf("src/lib/platform-agent-suggestions-actions.ts");
async function actionsOf(file) {
  if (actionModules.has(file)) return actionModules.get(file);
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
    actionModules.set(file, loaded);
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

test("действия раздела по id запуска и черновика: агент не своей роли — «Нет права на это действие.» (тот же отказ, что у поручения), до Claude, решения и отправки", async () => {
  const actions = await sectionActions();
  const forbidden = aiAgentsErrorCopy("forbidden");
  const refused = { status: "failed", code: "forbidden", message: forbidden, requestId: REQUEST };
  for (const [label, actor, agentKey] of [
    ["продажник → Директор", SALES_PERSON, "director"], ["продажник → Куратор Китай", SALES_PERSON, "curator-cn"],
    ["куратор Китая → Продажи", CURATOR_CHINA, "sales"], ["куратор Китая → Куратор Малайзия", CURATOR_CHINA, "curator-my"],
  ]) {
    const w = world(agentKey);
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
    assert.deepEqual(fnsOf(w.staffRpc), ["ai_agents_run_get_v1"], `${label}: из базы сотрудника — только чтение запуска`);
    assert.deepEqual(fnsOf(w.service), ["ai_agent_runtime_draft_get_v1"], `${label}: service — только чтение черновика`);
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
