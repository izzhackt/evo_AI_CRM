// «Авторежим» кураторов внутри фоновой сверки: что делает приложение поверх решений базы. Правила дней и дел проверяет база
// (supabase/tests/platform_ai_agent_autopilot.sql); здесь — разбор ответа, суточный лимит трат и запуск Claude.
import assert from "node:assert/strict";
import test from "node:test";

import {
  autopilotRunPrompt,
  parseAutopilotRun,
} from "../src/lib/ai-agents/autopilot.ts";
import { runAiAgentAutopilots } from "../src/lib/server/ai-agents/autopilot.ts";
import { aiAgentHref, parseAiAgentRoute } from "../src/lib/v3/ai-agents-view.ts";
import { ORG, RUN_ID, claudeError, fakeClaude, fakeRpc, runtimeDeps } from "./ai-agents-fakes.mjs";

const CASE_A = "a1111111-1111-4111-8111-111111111111";
const CASE_B = "b2222222-2222-4222-8222-222222222222";
const DAY = "2026-10-22";
const LAUNCH = {
  key: "curator-cn", title: "Куратор Китай", model: "claude-sonnet-5-5", claudeAgentId: "agent_cn", agentVersion: 4,
  environmentId: "env_1", vaultId: "vault_1", runBudgetUsd: 2,
};
const ran = (extra = {}) => ({
  status: "ok", mode: "on", day: DAY, messages: 2, tasks: 3, proposals: 1, skipped: 4,
  judgement: [{ caseId: CASE_A, reason: "review" }, { caseId: CASE_B, reason: "university" }], launch: LAUNCH, ...extra,
});
const SESSION = { id: "sesn_auto", status: "running" };

function setup({ answers = {}, spentCents = 0, claudeRoutes = {}, reserve } = {}) {
  const service = fakeRpc({
    ai_agent_autopilot_run_v1: (args) => answers[args.p_agent_key] ?? { data: { status: "off" } },
    ai_agent_runtime_daily_spend_v1: () => ({ data: { day: DAY, spentCents, open: [] } }),
    ai_agent_runtime_run_reserve_v1: reserve ?? (() => ({ data: { reserved: true, runId: RUN_ID } })),
    ai_agent_runtime_run_update_v1: () => ({ data: { ok: true } }),
  });
  const claude = fakeClaude({ "POST /v1/sessions": SESSION, ...claudeRoutes });
  const { deps, logs } = runtimeDeps({ claude, service });
  const run = (keys = ["curator-cn"]) => runAiAgentAutopilots({
    client: service.client, anthropic: deps.anthropic(), deps, organizationId: ORG, keys, shouldStop: () => false,
  });
  return { service, claude, logs, run };
}

test("only curators are asked; a quiet, switched-off or already finished day starts nothing", async () => {
  const { run, service, claude } = setup({ answers: { "curator-cn": { data: { status: "quiet" } }, "curator-my": { data: { status: "done_today" } } } });
  const report = await run(["sales", "director", "curator-cn", "curator-my", "curator-eu"]);
  assert.deepEqual(report, { ran: 0, messages: 0, tasks: 0, proposals: 0, launched: 0, capped: 0, failed: 0 });
  assert.deepEqual(service.called("ai_agent_autopilot_run_v1").map((call) => call.args.p_agent_key), ["curator-cn", "curator-my", "curator-eu"]);
  assert.equal(claude.calls.length, 0);
});

test("a dry run and a day with nothing to judge count but never start Claude", async () => {
  const { run, claude, service } = setup({ answers: {
    "curator-cn": { data: ran({ mode: "dry_run", launch: null }) },
    "curator-my": { data: ran({ judgement: [] }) },
  } });
  const report = await run(["curator-cn", "curator-my"]);
  assert.equal(report.ran, 2);
  assert.deepEqual([report.messages, report.tasks, report.proposals, report.launched], [4, 6, 2, 0]);
  assert.equal(claude.calls.length, 0);
  assert.equal(service.called("ai_agent_runtime_run_reserve_v1").length, 0);
});

test("judgement work starts one auto run a day, limited by what is left of the daily budget", async () => {
  const { run, service, claude } = setup({ answers: { "curator-cn": { data: ran() } }, spentCents: 190 });
  const report = await run();
  assert.equal(report.launched, 1);
  const [reserve] = service.called("ai_agent_runtime_run_reserve_v1");
  assert.equal(reserve.args.p_trigger_kind, "auto");
  assert.equal(reserve.args.p_dedupe_key, `auto:${DAY}`);
  assert.equal(reserve.args.p_started_by_membership_id, null);
  assert.equal(reserve.args.p_send_authority_sha256, null);
  const [session] = claude.callsFor("POST", "/v1/sessions");
  const text = JSON.stringify(session.body.initial_events);
  for (const id of [CASE_A, CASE_B]) assert.ok(text.includes(id), id);
  // Расход 1,90 из 3 долларов: запуску достаётся не больше оставшихся 1,10, хотя его потолок 2.
  assert.equal(session.body.budget.max_list_cost.amount, "110");
  assert.equal(service.called("ai_agent_runtime_run_update_v1").at(-1).args.p_patch.sessionId, "sesn_auto");
});

test("a spent daily budget starts nothing", async () => {
  const spent = setup({ answers: { "curator-cn": { data: ran() } }, spentCents: 300 });
  const report = await spent.run();
  assert.equal(report.capped, 1);
  assert.equal(spent.claude.calls.length, 0);
  assert.equal(spent.service.called("ai_agent_runtime_run_reserve_v1").length, 0);
});

test("a taken reservation starts no session; a failed session is recorded on the run", async () => {
  const taken = setup({ answers: { "curator-cn": { data: ran() } }, reserve: () => ({ data: { reserved: false, reason: "duplicate" } }) });
  assert.equal((await taken.run()).launched, 0);
  assert.equal(taken.claude.calls.length, 0);
  const broken = setup({
    answers: { "curator-cn": { data: ran() } },
    claudeRoutes: { "POST /v1/sessions": claudeError(429, "rate_limit_error", "slow down") },
  });
  const report = await broken.run();
  assert.equal(report.failed, 1);
  assert.equal(broken.service.called("ai_agent_runtime_run_update_v1").at(-1).args.p_patch.status, "failed");
});

test("a database without the auto mode is not a failure; any other error is", async () => {
  const missing = setup({ answers: { "curator-cn": { error: { code: "PGRST202", message: "no function" } } } });
  assert.equal((await missing.run()).failed, 0);
  const broken = setup({ answers: { "curator-cn": { error: { code: "57014", message: "timeout" } } } });
  assert.equal((await broken.run()).failed, 1);
  const nonsense = setup({ answers: { "curator-cn": { data: { status: "maybe" } } } });
  assert.equal((await nonsense.run()).failed, 1);
});

test("the answer of the database is read tolerantly, and only whole judgement items and launches survive", () => {
  const run = parseAutopilotRun({ ...ran(), later: "field", judgement: [
    { caseId: CASE_A.toUpperCase(), reason: "review" }, { caseId: "nope", reason: "review" }, { caseId: CASE_B, reason: "other" },
  ], launch: { ...LAUNCH, vaultId: "" } });
  assert.deepEqual(run.judgement, [{ caseId: CASE_A, reason: "review" }]);
  assert.equal(run.launch, null);
  assert.equal(parseAutopilotRun({ status: "maybe" }), null);
  assert.equal(parseAutopilotRun(null), null);
  const prompt = autopilotRunPrompt(ran().judgement);
  for (const needle of [CASE_A, CASE_B, "propose_document_review", "propose_university"]) assert.ok(prompt.includes(needle), needle);
});

test("the full autopilot lists have their own addresses on the overview; anything else is not a page", () => {
  assert.equal(aiAgentHref("curator-cn", { tab: "overview", autopilot: "log" }), "/ai-agents/curator-cn?tab=overview&autopilot=log");
  assert.equal(parseAiAgentRoute({ tab: "overview", autopilot: "next" })?.autopilotList, "next");
  assert.equal(parseAiAgentRoute({ tab: "overview" })?.autopilotList, undefined);
  assert.equal(parseAiAgentRoute({ tab: "overview", autopilot: "all" }), null);
  assert.equal(parseAiAgentRoute({ tab: "overview", autopilot: ["log", "next"] }), null);
});
