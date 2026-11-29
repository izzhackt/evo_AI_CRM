// «ИИ-агенты»: каждая роль видит и поручает только своим агентам (решение владельца 27.11.2026, повторено 29.11.2026).
// Один помощник на сервере (`src/lib/server/ai-agents/agent-access.ts`) решает по живому снимку сотрудника: системная роль,
// права и области назначений. Сотрудники, права и назначения здесь выдуманы.
//
//   node --conditions=react-server --experimental-strip-types --test tests/ai-agents-role-access.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { AI_AGENT_CATALOG, AI_AGENT_KEYS } from "../src/lib/ai-agents/contract.ts";
import {
  AI_AGENTS_CURATOR_PERMISSIONS,
  AI_AGENTS_SALES_PERMISSION,
  aiAgentAllowedFor,
  aiAgentKeysFor,
  aiAgentsAccess,
} from "../src/lib/server/ai-agents/agent-access.ts";
import { aiAgentsListOnly } from "../src/lib/v3/ai-agents-view.ts";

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
});
