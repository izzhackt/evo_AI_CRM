import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import {
  AI_AGENT_CATALOG,
  AI_AGENT_DRAFT_STATUSES,
  AI_AGENT_LIMITS,
  AI_AGENT_MCP_RPC,
  AI_AGENT_MODELS,
  AI_AGENT_RUNTIME_RPC,
  AI_AGENT_RUN_STATUSES,
  AI_AGENT_STAFF_RPC,
  AI_AGENT_TOOLS,
  AI_AGENT_TRIGGER_KINDS,
  AI_AGENT_DIGEST_KINDS,
  AI_AGENT_TOOL_ERROR_CODES,
} from "../src/lib/ai-agents/contract.ts";
import {
  AI_AGENT_CAP_OPEN_RUN_WINDOW_MINUTES,
  AI_AGENT_CAP_TIME_ZONE,
  AI_AGENT_DAILY_BUDGET_REACHED_CODE,
  AI_AGENT_DAILY_SPEND_RPC,
} from "../src/lib/ai-agents/daily-cap.ts";
import { ADMISSIONS_PIPELINE_DIRECTIONS, pipelineStepsFor } from "../src/lib/admissions-pipeline-steps.ts";
import { UNIVERSITY_LEVELS } from "../src/lib/platform-university-catalog.ts";
import { catalogApplicationDegree } from "../src/lib/portal/catalog-preparations.ts";
import { AI_AUTOSEND_REASON_RU } from "../src/lib/v3/ai-agent-autosend.ts";
import { AI_CHANNEL_OFF_CODE } from "../src/lib/ai-agents/channels.ts";
import { AI_WINDOW_UNAVAILABLE } from "../src/lib/v3/ai-agent.ts";
import { B2B_LOG_LABELS } from "../src/lib/v3/b2b.ts";
import {
  AI_CONSENT_MISSING_CHAT_LINE,
  AI_CONSENT_MISSING_CODE,
  AI_CONSENT_POLICY_VERSION,
  AI_CONSENT_SOURCES,
  AI_CONSENT_STATUSES,
} from "../src/lib/ai-agents/consent.ts";
import {
  AI_AGENT_AUTOPILOT_ACTIONS,
  AI_AGENT_AUTOPILOT_KEYS,
  AI_AGENT_AUTOPILOT_MODES,
  AI_AGENT_AUTOPILOT_REASONS,
  AI_AGENT_AUTOPILOT_RPC,
  AI_AGENT_AUTOPILOT_SKIP_LABELS,
} from "../src/lib/ai-agents/autopilot.ts";
import { AI_AGENT_TOOL_GRANTS } from "../src/content/ai-agents/tool-grants.generated.ts";

// Migration 317 mirrors the frozen contract (src/lib/ai-agents/contract.ts): the tool schemas the database enforces,
// the seeded catalog, the RPC names, the status lists and the numeric limits. The database is the last line of
// defence, so a contract edit that is not carried into the migration must fail here, not in production.
const SOURCE = readFileSync(new URL("../supabase/migrations/317_platform_ai_agents_managed.sql", import.meta.url), "utf8");
const SUITE = readFileSync(new URL("../supabase/tests/platform_ai_agents_managed.sql", import.meta.url), "utf8");
// Migration 318 (review #1290) replaces three 317 functions and adds two runtime functions (the environment lease).
const SOURCE_318 = readFileSync(new URL("../supabase/migrations/318_platform_ai_agents_followups.sql", import.meta.url), "utf8");
const SUITE_318 = readFileSync(new URL("../supabase/tests/platform_ai_agents_followups.sql", import.meta.url), "utf8");
// Migration 319 (stack audit of 24.10.2026) replaces ten more 317 functions: the repeat key of three writes, the audit of
// six reads and the action log; it adds three closed helpers and no function of schema platform.
const SOURCE_319 = readFileSync(new URL("../supabase/migrations/319_platform_ai_agents_hardening.sql", import.meta.url), "utf8");
const SUITE_319 = readFileSync(new URL("../supabase/tests/platform_ai_agents_hardening.sql", import.meta.url), "utf8");
// Migration 320 (student consent to AI helpers, 25.10.2026) replaces the account-deletion closure of 280, two functions of 317 and three
// of 319, patches thirteen Gemini / document recognition functions of 066-277 and 162 by checked fragments, and adds one table, three RPCs and
// six closed helpers.
const SOURCE_280 = readFileSync(new URL("../supabase/migrations/280_platform_account_deletion.sql", import.meta.url), "utf8");
const SOURCE_315 = readFileSync(new URL("../supabase/migrations/315_platform_account_deletion_p3.sql", import.meta.url), "utf8");
const SOURCE_355 = readFileSync(new URL("../supabase/migrations/355_platform_ai_consent_android_source.sql", import.meta.url), "utf8");
const SOURCE_320 = readFileSync(new URL("../supabase/migrations/320_platform_student_ai_consent.sql", import.meta.url), "utf8");
const SUITE_320 = readFileSync(new URL("../supabase/tests/platform_student_ai_consent.sql", import.meta.url), "utf8");
// Migration 322 (written as 321, renumbered at merge; daily spend of an agent for the WhatsApp limit, 26.10.2026) adds one read-only runtime function and replaces nothing.
const SOURCE_322 = readFileSync(new URL("../supabase/migrations/322_platform_ai_agents_daily_spend.sql", import.meta.url), "utf8");
// 420 adds the run trigger function (runtime) and the scope check (MCP) and replaces nothing but the reserve guard.
const SOURCE_420 = readFileSync(new URL("../supabase/migrations/420_platform_ai_agent_trigger_scope.sql", import.meta.url), "utf8");
const SOURCE_385 = readFileSync(new URL("../supabase/migrations/385_platform_leads_is_test.sql", import.meta.url), "utf8");
// Очередь отложенных событий и «один запуск по событию»: файл ищется по имени, а не номеру.
const EVENT_QUEUE_FILE = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((name) => name.endsWith("_platform_ai_agent_event_queue.sql"));
const SOURCE_EVENT_QUEUE = readFileSync(new URL(`../supabase/migrations/${EVENT_QUEUE_FILE[0]}`, import.meta.url), "utf8");
// Автосинхронизация (03.12.2026): файл ищется по имени, а не номеру — номер берётся свободный на момент слияния.
const AUTO_SYNC_FILE = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((name) => name.endsWith("_platform_ai_agents_auto_sync.sql"));
const SOURCE_AUTO_SYNC = readFileSync(new URL(`../supabase/migrations/${AUTO_SYNC_FILE[0]}`, import.meta.url), "utf8");
const SUITE_322 = readFileSync(new URL("../supabase/tests/platform_ai_agents_daily_spend.sql", import.meta.url), "utf8");
// «Одобрить и отправить» (27.12.2026): одна функция сотрудника. Файл ищется по имени — номер берётся свободный на момент слияния.
const APPROVE_SEND_FILE = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((name) => name.endsWith("_platform_ai_agent_draft_approve_send.sql"));
const SOURCE_APPROVE_SEND = readFileSync(new URL(`../supabase/migrations/${APPROVE_SEND_FILE[0]}`, import.meta.url), "utf8");
// 382 adds the two dossier tools: two more rows of the registry, two more functions of schema platform, no replaced body.
const SOURCE_382 = readFileSync(new URL("../supabase/migrations/382_platform_ai_agent_dossiers.sql", import.meta.url), "utf8");
const DOSSIER_TOOLS = ["get_case_dossier", "get_lead_dossier"];
// 381 («мозг компании», 28.11.2026): the 25th tool, get_company_facts, its schema row, the facts table and three staff functions.
const SOURCE_381 = readFileSync(new URL("../supabase/migrations/381_platform_company_facts.sql", import.meta.url), "utf8");
const SUITE_381 = readFileSync(new URL("../supabase/tests/platform_company_facts.sql", import.meta.url), "utf8");
// 383 adds the write tool propose_next_step (a suggestion a person accepts) and three staff RPCs; no existing body is replaced.
const SOURCE_383 = readFileSync(new URL("../supabase/migrations/383_platform_agent_suggestions.sql", import.meta.url), "utf8");
const SUGGESTION_FUNCTIONS = ["agent_case_target_v1", "agent_suggestion_decide_v1", "agent_suggestion_read_v1", "ai_agent_tool_propose_next_step_v1", "case_handoff_note_v1"];
// Расходы компании у «Директора»: один инструмент чтения. Файл ищется по имени — номер назначается при слиянии.
const EXPENSES_REPORT_FILE = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((name) => name.endsWith("_platform_ai_agent_expenses_report.sql"));
const SOURCE_EXPENSES_REPORT = readFileSync(new URL(`../supabase/migrations/${EXPENSES_REPORT_FILE[0]}`, import.meta.url), "utf8");
// Отчёты ОП «Директора»: два инструмента чтения. Файл ищется по имени — номер назначается при слиянии.
const SALES_REPORTS_FILE = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((name) => name.endsWith("_platform_ai_agent_sales_reports.sql"));
const SOURCE_SALES_REPORTS = readFileSync(new URL(`../supabase/migrations/${SALES_REPORTS_FILE[0]}`, import.meta.url), "utf8");
const SALES_REPORT_TOOLS = ["sales_activity", "student_debts"];
// B2B-отчёт «Директора»: один инструмент чтения. Файл ищется по имени — номер назначается при слиянии.
const B2B_REPORT_FILE = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((name) => name.endsWith("_platform_ai_agent_b2b_report.sql"));
const SOURCE_B2B_REPORT = readFileSync(new URL(`../supabase/migrations/${B2B_REPORT_FILE[0]}`, import.meta.url), "utf8");
// 336 updates the get_case row (section «questionnaire»), the B2B history (01.01.2027) the two partner rows that take a
// kind and the sales report migration the sales_report row (signed_from, signed_to): the registry is the seeds with those
// rows replaced. The two later files are found by name: their numbers are assigned at merge.
const SOURCE_336 = readFileSync(new URL("../supabase/migrations/336_platform_ai_agent_case_questionnaire.sql", import.meta.url), "utf8");
const schemaUpdates = (source) => [...source.matchAll(/UPDATE platform_private\.ai_agent_tool_schemas SET input_schema = \$j\$(.*?)\$j\$::jsonb\s*WHERE tool = '([a-z_]+)';/gsu)]
  .map(([, schema, name]) => [name, JSON.parse(schema)]);
const B2B_HISTORY_FILE = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((name) => name.endsWith("_platform_b2b_history.sql"));
const SOURCE_B2B_HISTORY = readFileSync(new URL(`../supabase/migrations/${B2B_HISTORY_FILE[0]}`, import.meta.url), "utf8");
const SCHEMA_UPDATES = new Map([...schemaUpdates(SOURCE_336), ...schemaUpdates(SOURCE_B2B_HISTORY), ...schemaUpdates(SOURCE_SALES_REPORTS)]);
const TEST_SCRIPT = readFileSync(new URL("../scripts/test-runners/test-postgres-authorization.sh", import.meta.url), "utf8");
// Сводный отчёт по делам для «Отчёта ОЗО»: один инструмент чтения, только для агента director. Файл ищется по имени.
const ADMISSIONS_FILE = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((name) => name.endsWith("_platform_ai_agent_admissions_report.sql"));
const SOURCE_ADMISSIONS = readFileSync(new URL(`../supabase/migrations/${ADMISSIONS_FILE[0]}`, import.meta.url), "utf8");
const SUITE_ADMISSIONS = readFileSync(new URL("../supabase/tests/platform_ai_agent_admissions_report.sql", import.meta.url), "utf8");
// «Партнёры (B2B)»: восьмой агент и восемь инструментов партнёров. Файл ищется по имени — номер временный до слияния.
const B2B_AGENT_FILE = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((name) => name.endsWith("_platform_b2b_agent.sql"));
const SOURCE_B2B = readFileSync(new URL(`../supabase/migrations/${B2B_AGENT_FILE[0]}`, import.meta.url), "utf8");
// «Директору» — отчёт «Маркетинга»: один инструмент чтения. Файл ищется по имени — номер временный до слияния.
const MARKETING_REPORT_FILE = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((name) => name.endsWith("_platform_ai_agent_marketing_report.sql"));
const SOURCE_MARKETING_REPORT = readFileSync(new URL(`../supabase/migrations/${MARKETING_REPORT_FILE[0]}`, import.meta.url), "utf8");
const SUITE_B2B = readFileSync(new URL("../supabase/tests/platform_b2b_agent.sql", import.meta.url), "utf8");
const PARTNER_TOOLS = ["add_partner", "add_partner_contact", "add_partner_note", "draft_partner_message", "get_partner", "list_partners", "stop_partner", "update_partner"];
// Инструменты кураторов (анкета и предложения по делу). Номер миграции временный: её ищем по имени.
const CURATOR_FILE = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((name) => name.endsWith("_platform_ai_agent_curator_tools.sql"));
const SOURCE_CURATOR = readFileSync(new URL(`../supabase/migrations/${CURATOR_FILE[0]}`, import.meta.url), "utf8");
const CURATOR_TOOLS = ["get_case_anketa", "propose_document_deadlines", "propose_document_review", "propose_stage", "propose_university"];

test("the tool schema table is the contract's registry, row for row", () => {
  const rowPattern = /\('([a-z0-9_]+)', '(read|write)', '(none|read|write)', \$j\$(.*?)\$j\$::jsonb\)/gsu;
  const seedRows = (source) => [...source.matchAll(rowPattern)].map(
    ([, name, kind, audit, schema]) => ({ name, kind, audit, schema: SCHEMA_UPDATES.get(name) ?? JSON.parse(schema) }),
  );
  const rows317 = seedRows(SOURCE);
  const rows381 = seedRows(SOURCE_381);
  const rows382 = seedRows(SOURCE_382);
  assert.deepEqual(rows381.map((row) => row.name), ["get_company_facts"], "381 adds exactly the get_company_facts row");
  const rows383 = seedRows(SOURCE_383);
  const rowsCurator = seedRows(SOURCE_CURATOR);
  assert.deepEqual(rowsCurator.map((row) => row.name).sort(), CURATOR_TOOLS, "the curator migration seeds exactly the five tools");
  for (const row of rowsCurator) assert.deepEqual([row.kind, row.audit], row.name === "get_case_anketa" ? ["read", "read"] : ["write", "write"], row.name);
  const rowsB2b = seedRows(SOURCE_B2B);
  assert.equal(B2B_AGENT_FILE.length, 1, "one B2B agent migration");
  assert.deepEqual(rowsB2b.map((row) => row.name).sort(), PARTNER_TOOLS, "the B2B migration seeds exactly the partner tools");
  const rowsReports = seedRows(SOURCE_SALES_REPORTS);
  assert.deepEqual(rowsReports.map((row) => [row.name, row.kind, row.audit]), SALES_REPORT_TOOLS.map((name) => [name, "read", "none"]));
  assert.equal(B2B_REPORT_FILE.length, 1, "one B2B report migration");
  const rowsB2bReport = seedRows(SOURCE_B2B_REPORT);
  assert.deepEqual(rowsB2bReport.map((row) => [row.name, row.kind, row.audit]), [["b2b_report", "read", "none"]]);
  assert.equal(MARKETING_REPORT_FILE.length, 1, "one marketing report migration");
  const rowsMarketing = seedRows(SOURCE_MARKETING_REPORT);
  assert.deepEqual(rowsMarketing.map((row) => [row.name, row.kind, row.audit]), [["marketing_report", "read", "none"]]);
  assert.equal(EXPENSES_REPORT_FILE.length, 1, "one expenses report migration");
  const rowsExpenses = seedRows(SOURCE_EXPENSES_REPORT);
  assert.deepEqual(rowsExpenses.map((row) => [row.name, row.kind, row.audit]), [["expenses_report", "read", "none"]]);
  const rows = [...rows317, ...rows381, ...rows382, ...rows383, ...rowsB2b, ...rowsCurator, ...rowsReports, ...rowsB2bReport, ...rowsMarketing, ...rowsExpenses];
  assert.deepEqual(rows383.map((row) => row.name), ["propose_next_step"], "383 seeds exactly propose_next_step");
  assert.deepEqual([rows383[0].kind, rows383[0].audit], ["write", "write"], "propose_next_step is an audited write");
  assert.equal(B2B_HISTORY_FILE.length, 1, "one B2B history migration");
  assert.deepEqual([...SCHEMA_UPDATES.keys()], ["get_case", "add_partner", "update_partner", "sales_report"],
    "336 updates the get_case row, the B2B history the two partner rows that take a kind, the sales reports the sales_report row");
  assert.equal(rows317.length, 24, "317 seeds 24 tools");
  assert.deepEqual(rows382.map((row) => row.name).sort(), DOSSIER_TOOLS, "382 seeds exactly the two dossier tools");
  for (const row of rows382) assert.deepEqual([row.kind, row.audit], ["read", "read"], `${row.name}: a sensitive read, audited`);
  // Отчёт ОЗО добавляет свой ряд отдельно.
  assert.equal(ADMISSIONS_FILE.length, 1, "one admissions report migration");
  const rowsAdmissions = seedRows(SOURCE_ADMISSIONS);
  assert.deepEqual(rowsAdmissions.map((row) => [row.name, row.kind, row.audit]), [["admissions_report", "read", "none"]], "it seeds one read tool");
  rows.push(...rowsAdmissions);
  assert.equal(rows.length, AI_AGENT_TOOLS.length);
  for (const tool of AI_AGENT_TOOLS) {
    const row = rows.find((candidate) => candidate.name === tool.name);
    assert.ok(row, `${tool.name} is seeded`);
    assert.equal(row.kind, tool.kind, `${tool.name} kind`);
    assert.equal(row.audit, tool.audit, `${tool.name} audit`);
    assert.deepEqual(row.schema, JSON.parse(JSON.stringify(tool.inputSchema)), `${tool.name} schema`);
  }
});

test("every RPC the contract names exists in the migration, in the right schema", () => {
  const created = new Set([...SOURCE.matchAll(/CREATE FUNCTION platform\.([a-z0-9_]+)\(/gu)].map(([, name]) => name));
  const created318 = new Set([...SOURCE_318.matchAll(/CREATE FUNCTION platform\.([a-z0-9_]+)\(/gu)].map(([, name]) => name));
  const created382 = new Set([...SOURCE_382.matchAll(/CREATE FUNCTION platform\.([a-z0-9_]+)\(/gu)].map(([, name]) => name));
  const created381 = new Set([...SOURCE_381.matchAll(/CREATE FUNCTION platform\.([a-z0-9_]+)\(/gu)].map(([, name]) => name));
  const created383 = new Set([...SOURCE_383.matchAll(/CREATE FUNCTION platform\.([a-z0-9_]+)\(/gu)].map(([, name]) => name));
  assert.deepEqual([...created383].sort(), SUGGESTION_FUNCTIONS, "383 adds exactly the tool and four staff RPCs");
  for (const name of created383) assert.ok(!created.has(name) && !created318.has(name) && !created382.has(name), `${name} is new in 383`);
  for (const name of created318) assert.ok(!created.has(name), `${name} is new in 318`);
  // 385 adds the one runtime function that tells whether the lead of an event is a test lead.
  const created385 = new Set([...SOURCE_385.matchAll(/CREATE FUNCTION platform\.([a-z0-9_]+)\(/gu)].map(([, name]) => name));
  const created420 = new Set([...SOURCE_420.matchAll(/CREATE FUNCTION platform\.([a-z0-9_]+)\(/gu)].map(([, name]) => name));
  assert.deepEqual([...created420].sort(), [AI_AGENT_RUNTIME_RPC.runTrigger, AI_AGENT_RUNTIME_RPC.wahaMessageConversation, AI_AGENT_MCP_RPC.scopeCheck].sort(), "420 adds exactly the three functions");
  assert.equal(EVENT_QUEUE_FILE.length, 1, "one event queue migration");
  const createdEventQueue = new Set([...SOURCE_EVENT_QUEUE.matchAll(/CREATE FUNCTION platform\.([a-z0-9_]+)\(/gu)].map(([, name]) => name));
  assert.deepEqual([...createdEventQueue].sort(),
    [AI_AGENT_RUNTIME_RPC.eventClaim, AI_AGENT_RUNTIME_RPC.eventDefer, AI_AGENT_RUNTIME_RPC.eventSweep, AI_AGENT_RUNTIME_RPC.runFollowUp].sort(),
    "the event queue migration adds exactly the three queue functions and the follow-up check");
  // The auto-sync migration adds exactly the three runtime functions: states, lock claim and lock release.
  assert.equal(AUTO_SYNC_FILE.length, 1, "one auto-sync migration");
  const createdAutoSync = new Set([...SOURCE_AUTO_SYNC.matchAll(/CREATE FUNCTION platform\.([a-z0-9_]+)\(/gu)].map(([, name]) => name));
  assert.deepEqual([...createdAutoSync].sort(),
    [AI_AGENT_RUNTIME_RPC.syncStates, AI_AGENT_RUNTIME_RPC.syncClaim, AI_AGENT_RUNTIME_RPC.syncRelease].sort());
  assert.deepEqual([...created382].sort(), DOSSIER_TOOLS.map((name) => `ai_agent_tool_${name}_v1`), "382 adds exactly the two dossier functions");
  for (const name of created382) assert.ok(!created.has(name) && !created318.has(name), `${name} is new in 382`);
  const createdAdmissions = new Set([...SOURCE_ADMISSIONS.matchAll(/CREATE FUNCTION platform\.([a-z0-9_]+)\(/gu)].map(([, name]) => name));
  assert.deepEqual([...createdAdmissions], ["ai_agent_tool_admissions_report_v1"], "the report migration adds exactly its tool to the API schema");
  assert.equal(CURATOR_FILE.length, 1, "one curator tools migration");
  const createdCurator = new Set([...SOURCE_CURATOR.matchAll(/CREATE FUNCTION platform\.([a-z0-9_]+)\(/gu)].map(([, name]) => name));
  assert.deepEqual([...createdCurator].sort(),
    [...CURATOR_TOOLS.map((name) => `ai_agent_tool_${name}_v1`), "agent_case_proposals_v1", "agent_proposal_decide_v1", "set_document_slot_deadline_v1"].sort(),
    "the curator tools migration adds exactly the five tools, the two staff reads of proposals and the slot deadline command");
  assert.equal(APPROVE_SEND_FILE.length, 1, "one approve-and-send migration");
  const createdApproveSend = new Set([...SOURCE_APPROVE_SEND.matchAll(/CREATE FUNCTION platform\.([a-z0-9_]+)\(/gu)].map(([, name]) => name));
  assert.deepEqual([...createdApproveSend], [AI_AGENT_STAFF_RPC.draftApproveSend], "it adds exactly the approval that authorizes the send");
  assert.equal(SALES_REPORTS_FILE.length, 1, "one sales reports migration");
  const createdReports = new Set([...SOURCE_SALES_REPORTS.matchAll(/CREATE FUNCTION platform\.([a-z0-9_]+)\(/gu)].map(([, name]) => name));
  assert.deepEqual([...createdReports].sort(), SALES_REPORT_TOOLS.map((name) => `ai_agent_tool_${name}_v1`), "it adds exactly the two report tools");
  const createdB2bReport = new Set([...SOURCE_B2B_REPORT.matchAll(/CREATE FUNCTION platform\.([a-z0-9_]+)\(/gu)].map(([, name]) => name));
  assert.deepEqual([...createdB2bReport], ["ai_agent_tool_b2b_report_v1"], "it adds exactly the B2B report tool");
  const createdB2b = new Set([...SOURCE_B2B.matchAll(/CREATE FUNCTION platform\.([a-z0-9_]+)\(/gu)].map(([, name]) => name));
  const createdMarketing = new Set([...SOURCE_MARKETING_REPORT.matchAll(/CREATE FUNCTION platform\.([a-z0-9_]+)\(/gu)].map(([, name]) => name));
  assert.deepEqual([...createdMarketing], ["ai_agent_tool_marketing_report_v1"], "it adds exactly the marketing report tool");
  const createdExpenses = new Set([...SOURCE_EXPENSES_REPORT.matchAll(/CREATE FUNCTION platform\.([a-z0-9_]+)\(/gu)].map(([, name]) => name));
  assert.deepEqual([...createdExpenses], ["ai_agent_tool_expenses_report_v1"], "it adds exactly the expenses tool");
  assert.deepEqual([...createdB2b].sort(), [...PARTNER_TOOLS.map((name) => `ai_agent_tool_${name}_v1`), AI_AGENT_RUNTIME_RPC.b2bFollowUp].sort(),
    "the B2B migration adds exactly the partner tools and the follow-up hold");
  for (const name of [
    ...Object.values(AI_AGENT_STAFF_RPC),
    ...Object.values(AI_AGENT_RUNTIME_RPC),
    ...Object.values(AI_AGENT_MCP_RPC),
    // Функция отчёта ОЗО создана своей миграцией и проверена выше.
    ...AI_AGENT_TOOLS.map((tool) => tool.rpc).filter((name) => !createdAdmissions.has(name)),
  ]) {
    assert.ok(created.has(name) || created318.has(name) || created381.has(name) || created382.has(name) || created383.has(name) || created385.has(name)
      || created420.has(name) || createdEventQueue.has(name) || createdAutoSync.has(name) || createdApproveSend.has(name)
      || createdB2b.has(name) || createdCurator.has(name) || createdReports.has(name) || createdB2bReport.has(name)
      || createdMarketing.has(name) || createdExpenses.has(name),
      `platform.${name} is created by 317, 318, 381, 382, 383, 385, 420, the event queue, the auto-sync, approve-and-send, `
      + "B2B, curator tools, the sales reports, the B2B report, the marketing report or the expenses report migration");
  }
  // Nothing extra in the public schema: 9 + 14 + 3 + 24 functions in 317, the two environment-lease functions in 318.
  assert.equal(created.size, 9 + 14 + 3 + 24);
  assert.deepEqual(
    [...created318].sort(),
    [AI_AGENT_RUNTIME_RPC.environmentClaim, AI_AGENT_RUNTIME_RPC.environmentRelease].sort(),
  );
});

test("318 pins the three 317 bodies it replaces by md5, and the md5 is the one of the text in the 317 file", () => {
  const body = (name) => {
    const start = SOURCE.indexOf(`CREATE FUNCTION platform.${name}(`);
    assert.notEqual(start, -1, name);
    const from = SOURCE.indexOf("AS $$", start) + "AS $$".length;
    return SOURCE.slice(from, SOURCE.indexOf("\n$$;", from) + 1);
  };
  const pinned = [...SOURCE_318.matchAll(/\('platform\.([a-z0-9_]+)\(([a-z0-9,]*)\)', '([0-9a-f]{32})'\)/gu)];
  assert.deepEqual(
    pinned.map(([, name]) => name).sort(),
    ["ai_agent_runtime_dispatch_targets_v1", "ai_agent_tool_send_message_v1", "ai_agents_run_authorize_v1"],
  );
  for (const [, name, , md5] of pinned) {
    assert.equal(createHash("md5").update(body(name), "utf8").digest("hex"), md5, `${name}: the anchor is the 317 text`);
    // Each pinned function is replaced in place, not duplicated under another name.
    assert.ok(SOURCE_318.includes(`CREATE OR REPLACE FUNCTION platform.${name}(`), `${name} is replaced`);
  }
  // The re-run refusal comes before the md5 check (a second apply says "already applied", not "drift").
  assert.ok(SOURCE_318.indexOf("a318_already_applied") < SOURCE_318.indexOf("a318_anchor_drift: % is not the 317 definition"));
});

test("318 replaces only the conditions it says: usable agent, derived send key, replay by draft state", () => {
  // (a) one shared rule, read by authorize and by the event targets; the 317 conditions are gone from both.
  assert.equal([...SOURCE_318.matchAll(/platform_private\.ai_agent_claude_usable\(a\)/gu)].length, 2, "exactly two callers: authorize and the event targets");
  const replaced = (name) => {
    const start = SOURCE_318.indexOf(`CREATE OR REPLACE FUNCTION platform.${name}(`);
    assert.notEqual(start, -1, name);
    return SOURCE_318.slice(start, SOURCE_318.indexOf("\n$$;", start));
  };
  for (const name of ["ai_agents_run_authorize_v1", "ai_agent_runtime_dispatch_targets_v1"]) {
    const text = replaced(name);
    assert.doesNotMatch(text, /sync_status <> 'ok'|sync_status = 'ok'/u, `${name}: the status no longer decides alone`);
    assert.match(text, /ai_agent_claude_usable\(a\)/u, name);
  }
  // (b) the derived key: separate namespace, per target and per normalized text, the 10-minute window, one lock, the replay helper.
  assert.match(SOURCE_318, /'send_message_auto:' \|\| platform_private\.ai_agent_sha256\(v_channel/u);
  assert.match(SOURCE_318, /pg_advisory_xact_lock\(pg_catalog\.hashtextextended\(p_organization_id::TEXT/u);
  assert.match(SOURCE_318, /ai_agent_dedupe_get\(p_organization_id, p_agent_key, v_key, INTERVAL '10 minutes'\)/u);
  assert.match(SOURCE_318, /RETURN platform_private\.ai_agent_send_replay\(p_organization_id, v_prior\)/u);
  assert.match(SOURCE_318, /ai_agent_dedupe_put\(p_organization_id, p_agent_key, v_key, v_result\)/u);
  assert.equal(AI_AGENT_LIMITS.idempotencyWindowMinutes, 10);
  // (c) the lease is three minutes and lives on the organization settings row.
  assert.match(SOURCE_318, /environment_claim_until = v_now \+ INTERVAL '3 minutes'/u);
  assert.match(SOURCE_318, /SELECT \* INTO s FROM platform_private\.ai_agents_org_settings x WHERE x\.organization_id = p_organization_id FOR UPDATE/u);
  // The migration and its suite carry no secret, address or person.
  assert.doesNotMatch(SOURCE_318, /sk-ant-|Bearer [A-Za-z0-9]|\+996\d{6,}|@gmail\.|@mail\./u);
  assert.doesNotMatch(SUITE_318, /sk-ant-|Bearer [A-Za-z0-9]|@gmail\.|@mail\./u);
  for (const address of SUITE_318.matchAll(/[A-Za-z0-9._-]+@[A-Za-z0-9.-]+/gu)) {
    assert.ok(/\.invalid$/u.test(address[0]), `unexpected address ${address[0]}`);
  }
});

test("the seeded catalog repeats AI_AGENT_CATALOG verbatim", () => {
  const valuesBlock = (source, first) => {
    const start = source.indexOf(`FROM (VALUES\n      ('${first}'`);
    assert.notEqual(start, -1, `the catalog VALUES list of ${first} is found`);
    return source.slice(start, source.indexOf(") AS c(key, group_key", start));
  };
  const block = `${valuesBlock(SOURCE, "director")}${valuesBlock(SOURCE_B2B, "b2b")}`;
  const rows = [
    ...block.matchAll(
      /\('([a-z0-9-]+)', '([a-z]+)', (\d+)::SMALLINT, '([^']+)',\s*'([^']+)',\s*(NULL(?:::TEXT)?|'[A-Z]+'),\s*(NULL(?:::TEXT)?|'[^']+'(?:::TEXT)?),\s*'([^']+)', (TRUE|FALSE), (TRUE|FALSE)\)/gu,
    ),
  ].map(([, key, group, sort, title, roleLine, direction, cron, tz, site, whatsapp]) => ({
    key,
    groupKey: group,
    sortOrder: Number(sort),
    title,
    roleLine,
    direction: direction.startsWith("NULL") ? null : direction.slice(1, -1),
    scheduleCron: cron.startsWith("NULL") ? null : cron.replace(/'/gu, "").replace("::TEXT", ""),
    scheduleTz: tz,
    triggerWebsiteLead: site === "TRUE",
    triggerWhatsappInbound: whatsapp === "TRUE",
  }));
  assert.equal(rows.length, AI_AGENT_CATALOG.length);
  for (const entry of AI_AGENT_CATALOG) {
    const row = rows.find((candidate) => candidate.key === entry.key);
    assert.ok(row, `${entry.key} is seeded`);
    assert.deepEqual(row, {
      key: entry.key,
      groupKey: entry.groupKey,
      sortOrder: entry.sortOrder,
      title: entry.title,
      roleLine: entry.roleLine,
      direction: entry.direction,
      scheduleCron: entry.scheduleCron,
      scheduleTz: entry.scheduleTz,
      triggerWebsiteLead: entry.triggerWebsiteLead,
      triggerWhatsappInbound: entry.triggerWhatsappInbound,
    });
  }
  // The test suite repeats the catalog as its own literal; the two must not drift apart either.
  for (const entry of AI_AGENT_CATALOG) {
    const suite = entry.key === "b2b" ? SUITE_B2B : SUITE;
    assert.ok(suite.includes(`'${entry.key}'`) && suite.includes(entry.title) && suite.includes(entry.roleLine), `${entry.key} is in the SQL suite`);
  }
});

test("the CHECK lists carry the contract's models, run / draft statuses, trigger and digest kinds", () => {
  const constraint = (name) => {
    const at = SOURCE.indexOf(`CONSTRAINT ${name} CHECK`);
    assert.notEqual(at, -1, `${name} exists`);
    return SOURCE.slice(at, SOURCE.indexOf(",\n  CONSTRAINT", at) === -1 ? at + 600 : Math.min(SOURCE.indexOf(",\n  CONSTRAINT", at), at + 800));
  };
  for (const model of AI_AGENT_MODELS) assert.ok(constraint("ai_agents_model_check").includes(`'${model.id}'`), model.id);
  for (const status of AI_AGENT_RUN_STATUSES) assert.ok(constraint("ai_agent_runs_status_check").includes(`'${status}'`), status);
  // Список видов запуска меняется миграциями: берётся последнее определение ограничения.
  const triggers = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((name) => name.endsWith(".sql")).sort()
    .flatMap((name) => [...readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8")
      .matchAll(/CONSTRAINT ai_agent_runs_trigger_check\s+CHECK \(trigger_kind IN \(([^)]*)\)\)/gu)].map(([, list]) => list)).at(-1);
  for (const kind of AI_AGENT_TRIGGER_KINDS) assert.ok(triggers.includes(`'${kind}'`), kind);
  for (const status of AI_AGENT_DRAFT_STATUSES) assert.ok(constraint("ai_agent_drafts_status_check").includes(`'${status}'`), status);
  for (const kind of AI_AGENT_DIGEST_KINDS) assert.ok(constraint("ai_agent_digests_kind_check").includes(`'${kind}'`), kind);
});

// Авторежим (31.12.2026): файл ищется по имени — номер берётся свободный на момент слияния.
const AUTOPILOT_FILE = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((name) => name.endsWith("_platform_ai_agent_autopilot.sql"));

const autopilotSql = () => readFileSync(new URL(`../supabase/migrations/${AUTOPILOT_FILE[0]}`, import.meta.url), "utf8");

test("the auto mode names the same functions, agents, modes, reasons and skip codes in the database and the application", () => {
  const sql = autopilotSql();
  for (const name of Object.values(AI_AGENT_AUTOPILOT_RPC)) assert.ok(sql.includes(`CREATE FUNCTION platform.${name}(`), name);
  const check = (column) => [...new RegExp(`CHECK \\(${column} IN \\(([^)]*)\\)`, "u").exec(sql)[1].matchAll(/'([a-z_-]+)'/gu)]
    .map(([, value]) => value);
  assert.deepEqual(check("agent_key"), [...AI_AGENT_AUTOPILOT_KEYS]);
  assert.deepEqual(check("mode"), [...AI_AGENT_AUTOPILOT_MODES]);
  assert.deepEqual(check("reason"), [...AI_AGENT_AUTOPILOT_REASONS]);
  assert.deepEqual(check("action"), [...AI_AGENT_AUTOPILOT_ACTIONS]);
  const skips = new Set([...sql.matchAll(/(?:skip_reason|v_skip) :?= '([a-z_]+)'/gu)].map(([, code]) => code));
  assert.deepEqual([...skips].sort(), Object.keys(AI_AGENT_AUTOPILOT_SKIP_LABELS).sort());
});

test("switching the auto mode off closes every writing tool a curator has", () => {
  const sql = autopilotSql();
  const [, list] = /p_tool IN \(([^)]*)\)\s+AND platform_private\.ai_agent_autopilot_run_open/u.exec(sql);
  const closed = [...list.matchAll(/'([a-z_]+)'/gu)].map(([, name]) => name).sort();
  const writing = new Set(AI_AGENT_TOOLS.filter((tool) => tool.kind === "write").map((tool) => tool.name));
  const curators = new Set(AI_AGENT_AUTOPILOT_KEYS.flatMap((key) => AI_AGENT_TOOL_GRANTS[key]).filter((name) => writing.has(name)));
  assert.deepEqual(closed, [...curators].sort());
});

test("the numeric limits of the contract are the ones the database applies", () => {
  assert.equal(AI_AGENT_LIMITS.whatsappStaffQuietMinutes, 30);
  assert.match(SOURCE, /ai_agent_staff_active\(p_organization_id, v_conv\.id, 30\)/u);
  assert.equal(AI_AGENT_LIMITS.whatsappPerConversationPerHour, 6);
  assert.equal(AI_AGENT_LIMITS.whatsappPerOrganizationPerHour, 60);
  assert.match(SOURCE, /d\.id IS DISTINCT FROM p_exclude\s+AND d\.created_at > clock_timestamp\(\) - INTERVAL '1 hour'\) >= 6/u);
  assert.match(SOURCE, /\) >= 60\s*\$\$/u);
  assert.equal(AI_AGENT_LIMITS.draftTtlDays, 7);
  assert.match(SOURCE, /expires_at TIMESTAMPTZ NOT NULL DEFAULT now\(\) \+ INTERVAL '7 days'/u);
  assert.equal(AI_AGENT_LIMITS.tokenPreviousGraceMinutes, 10);
  assert.match(SOURCE, /v_now \+ INTERVAL '10 minutes'/u);
  assert.equal(AI_AGENT_LIMITS.fileGrantTtlSeconds, 600);
  assert.match(SOURCE, /v_ttl INTEGER := 600/u);
  assert.equal(AI_AGENT_LIMITS.fileGrantMaxUses, 3);
  assert.match(SOURCE, /max_uses INTEGER NOT NULL DEFAULT 3/u);
  assert.equal(AI_AGENT_LIMITS.fileMaxBytes, 26_214_400);
  assert.match(SOURCE, /v_max_bytes CONSTANT BIGINT := 26214400/u);
  assert.equal(AI_AGENT_LIMITS.instructionsMaxChars, 60_000);
  assert.match(SOURCE, /char_length\(instructions_override\) <= 60000/u);
  assert.equal(AI_AGENT_LIMITS.whatsappTextMaxChars, 4_000);
  assert.equal(AI_AGENT_LIMITS.portalTextMaxChars, 8_000);
  assert.match(SOURCE, /WHEN 'whatsapp' THEN 4000 ELSE 8000/u);
  assert.equal(AI_AGENT_LIMITS.digestBodyMaxChars, 30_000);
  assert.equal(AI_AGENT_LIMITS.digestMetricsMaxBytes, 16_384);
  assert.match(SOURCE, /octet_length\(metrics::TEXT\) <= 16384/u);
});

test("every audit action the partner tools write has a Russian label in the partner log", () => {
  const actions = [...new Set([...SOURCE_B2B.matchAll(/'(b2b\.agent\.[a-z0-9_.]+)'/gu)].map(([, action]) => action))].sort();
  assert.equal(actions.length, 6, `the partner tools write six kinds of actions: ${actions.join(", ")}`);
  for (const action of actions) assert.ok(B2B_LOG_LABELS[action], `${action} has no label`);
});

test("the migration never stores a secret or a person: no key, no token value, no real contact", () => {
  assert.doesNotMatch(SOURCE, /sk-ant-|EVO_ANTHROPIC_API_KEY\s*=|Bearer [A-Za-z0-9]/u);
  assert.doesNotMatch(SOURCE, /\+996\d{6,}|@gmail\.|@mail\.|IBAN|BIC\b/u);
  assert.doesNotMatch(SUITE, /sk-ant-|@gmail\.|@mail\./u);
  // Synthetic e-mail addresses of the suite are on the reserved .invalid domain; WhatsApp chat ids are the harness's
  // synthetic numbers (the same 7996770NNNN family the other WAHA suites use).
  for (const address of SUITE.matchAll(/[A-Za-z0-9._-]+@[A-Za-z0-9.-]+/gu)) {
    assert.ok(/\.invalid$|^a\*\*\*@|^(true_|false_)?\d+@c\.us$/u.test(address[0]), `unexpected address ${address[0]}`);
  }
});

test("event runs: a stale open run does not block the next event; the Director is the system Admin's only", () => {
  // Reserve: an open website_lead / whatsapp_inbound run blocks the next only while it is younger than 15 minutes.
  assert.match(
    SOURCE,
    /r\.status IN \('starting', 'running'\) AND r\.started_at > clock_timestamp\(\) - INTERVAL '15 minutes'\s+ORDER BY r\.started_at DESC LIMIT 1/u,
  );
  // Authorize, runs list and run get (so also follow-up, interrupt, poll and transcript): the Director needs the system Admin.
  for (const guard of [
    /IF p_key = 'director' AND NOT v_actor\.is_admin THEN\s+RAISE EXCEPTION 'ai_agent_forbidden' USING ERRCODE = '42501';/gu,
    /IF r\.agent_key = 'director' AND NOT v_actor\.is_admin THEN\s+RAISE EXCEPTION 'ai_agent_forbidden' USING ERRCODE = '42501';/gu,
  ]) {
    assert.ok(guard.test(SOURCE), String(guard));
  }
  assert.equal([...SOURCE.matchAll(/IF p_key = 'director' AND NOT v_actor\.is_admin THEN/gu)].length, 2);
});

const REPLACED_319 = [
  "ai_agent_mcp_log_v1",
  "ai_agent_tool_add_note_v1",
  "ai_agent_tool_create_task_v1",
  "ai_agent_tool_get_case_chat_v1",
  "ai_agent_tool_get_case_v1",
  "ai_agent_tool_get_client_card_v1",
  "ai_agent_tool_get_conversation_v1",
  "ai_agent_tool_get_document_file_v1",
  "ai_agent_tool_get_lead_v1",
  "ai_agent_tool_post_digest_v1",
];

test("319 pins the ten 317 bodies it replaces by md5, and the md5 is the one of the text in the 317 file", () => {
  const body = (name) => {
    const start = SOURCE.indexOf(`CREATE FUNCTION platform.${name}(`);
    assert.notEqual(start, -1, name);
    const from = SOURCE.indexOf("AS $$", start) + "AS $$".length;
    return SOURCE.slice(from, SOURCE.indexOf("\n$$;", from) + 1);
  };
  const pinned = [...SOURCE_319.matchAll(/\('platform\.([a-z0-9_]+)\(([a-z0-9,]*)\)', '([0-9a-f]{32})'\)/gu)];
  assert.deepEqual(pinned.map(([, name]) => name).sort(), REPLACED_319);
  for (const [, name, , md5] of pinned) {
    assert.equal(createHash("md5").update(body(name), "utf8").digest("hex"), md5, `${name}: the anchor is the 317 text`);
    // Each pinned function is replaced in place (same signature, same grants), not duplicated under another name.
    assert.ok(SOURCE_319.includes(`CREATE OR REPLACE FUNCTION platform.${name}(`), `${name} is replaced`);
    assert.ok(!SOURCE_318.includes(`FUNCTION platform.${name}(`), `${name} was not touched by 318, so the 317 text is its last text`);
  }
  // 319 adds no function to schema platform: the RPC lists above stay exact.
  assert.doesNotMatch(SOURCE_319, /CREATE FUNCTION platform\./u);
  assert.deepEqual(
    [...SOURCE_319.matchAll(/CREATE FUNCTION platform_private\.([a-z0-9_]+)\(/gu)].map(([, name]) => name).sort(),
    ["ai_agent_audit_read", "ai_agent_auto_key", "ai_agent_dedupe_once"],
  );
  // The re-run refusal comes before the md5 check (a second apply says "already applied", not "drift").
  assert.ok(SOURCE_319.indexOf("a319_already_applied") < SOURCE_319.indexOf("a319_anchor_drift: % is not the 317 definition"));
});

test("319 gives the three writes a derived repeat key under one lock, in the contract's window", () => {
  const replaced = (name) => {
    const start = SOURCE_319.indexOf(`CREATE OR REPLACE FUNCTION platform.${name}(`);
    assert.notEqual(start, -1, name);
    return SOURCE_319.slice(start, SOURCE_319.indexOf("\n$$;", start));
  };
  for (const [tool, namespace] of [
    ["create_task", "create_task"],
    ["add_note", "add_note"],
    ["post_digest", "post_digest"],
  ]) {
    const text = replaced(`ai_agent_tool_${tool}_v1`);
    assert.match(text, new RegExp(`platform_private\\.ai_agent_auto_key\\('${namespace}', jsonb_build_array\\(`, "u"), `${tool}: the derived key`);
    assert.match(text, /v_prior := platform_private\.ai_agent_dedupe_once\(p_organization_id, p_agent_key, v_key\)/u, `${tool}: lock + lookup`);
    assert.match(text, /ai_agent_dedupe_put\(p_organization_id, p_agent_key, v_key, v_result\)/u, `${tool}: the first answer is stored under the same key`);
    // Normalized text as in 318: whitespace and case do not make a new call.
    assert.match(text, /ai_agent_send_text_norm\(p_args ->> '(title|body|body_md)'\)/u, `${tool}: normalized text`);
  }
  // The model's own keys keep their old names, so entries written by 317 stay valid.
  assert.match(replaced("ai_agent_tool_create_task_v1"), /'create_task:' \|\| v_idem/u);
  assert.match(replaced("ai_agent_tool_add_note_v1"), /'add_note:' \|\| v_idem/u);
  // Every part of a create_task call is in its key (the key expression itself, not the rest of the body).
  const createTask = replaced("ai_agent_tool_create_task_v1");
  const createTaskKey = createTask.slice(createTask.indexOf("ai_agent_auto_key('create_task'"), createTask.indexOf(")) END;"));
  for (const part of ["'title'", "'description'", "'assignee_id'", "'due_on'", "v_priority", "'case_id'", "'lead_id'"]) {
    assert.ok(createTaskKey.includes(part), `create_task key: ${part}`);
  }
  // add_note: the target (lead or case) and the text; post_digest: kind, title, text, charts, period.
  const addNoteText = replaced("ai_agent_tool_add_note_v1");
  const addNoteKey = addNoteText.slice(addNoteText.indexOf("ai_agent_auto_key('add_note'"), addNoteText.indexOf(")) END;"));
  for (const part of ["'lead_id'", "'case_id'", "'body'"]) assert.ok(addNoteKey.includes(part), `add_note key: ${part}`);
  const digestText = replaced("ai_agent_tool_post_digest_v1");
  const digestKey = digestText.slice(digestText.indexOf("ai_agent_auto_key('post_digest'"), digestText.indexOf("ai_agent_dedupe_once("));
  for (const part of ["'kind'", "'title'", "'body_md'", "'metrics'", "'period_from'", "'period_to'"]) {
    assert.ok(digestKey.includes(part), `post_digest key: ${part}`);
  }
  // The lock is the one of 318 (organization, agent, key) and lives until the end of the transaction; the window is the contract's.
  const once = SOURCE_319.slice(SOURCE_319.indexOf("CREATE FUNCTION platform_private.ai_agent_dedupe_once("));
  assert.match(once, /pg_advisory_xact_lock\(pg_catalog\.hashtextextended\(\s*p_organization_id::TEXT \|\| ':' \|\| p_agent_key \|\| ':' \|\| p_dedupe_key, 0\)\)/u);
  assert.match(once, /ai_agent_dedupe_get\(p_organization_id, p_agent_key, p_dedupe_key, INTERVAL '10 minutes'\)/u);
  assert.equal(AI_AGENT_LIMITS.idempotencyWindowMinutes, 10);
  // Derived keys fit the table's 200-character limit (longest namespace + 64 hex).
  assert.ok("post_digest_auto:".length + 64 <= 200 && "create_task_auto:".length + 64 <= 200);
  assert.match(SOURCE, /char_length\(dedupe_key\) BETWEEN 1 AND 200/u);
});

test("319 writes the audit of the six sensitive reads inside the read, and the action log no longer audits", () => {
  const replaced = (name) => {
    const start = SOURCE_319.indexOf(`CREATE OR REPLACE FUNCTION platform.${name}(`);
    assert.notEqual(start, -1, name);
    return SOURCE_319.slice(start, SOURCE_319.indexOf("\n$$;", start));
  };
  // The six are exactly the contract's audited reads.
  const allAudited = AI_AGENT_TOOLS.filter((tool) => tool.audit === "read").map((tool) => tool.name).sort();
  // 382 adds the two dossier reads, audited inside the function by the same helper (checked in its own test below);
  // the curator tools migration adds the anketa read, audited the same way (checked right here).
  assert.deepEqual(allAudited.filter((name) => DOSSIER_TOOLS.includes(name)), DOSSIER_TOOLS, "both dossier tools are audited reads");
  const anketa = SOURCE_CURATOR.slice(SOURCE_CURATOR.indexOf("CREATE FUNCTION platform.ai_agent_tool_get_case_anketa_v1("));
  const anketaBody = anketa.slice(0, anketa.indexOf("\n$$;"));
  assert.equal([...anketaBody.matchAll(/ai_agent_audit_read\(p_organization_id, p_agent_key, 'get_case_anketa',/gu)].length, 1, "the anketa read is audited once");
  assert.ok(anketaBody.indexOf("ai_agent_audit_read(") > anketaBody.indexOf("P0002"), "the anketa audit comes after the not-found check");
  const audited = allAudited.filter((name) => !DOSSIER_TOOLS.includes(name) && name !== "get_case_anketa");
  assert.equal(audited.length, 6);
  for (const name of audited) {
    const text = replaced(`ai_agent_tool_${name}_v1`);
    assert.equal([...text.matchAll(/ai_agent_audit_read\(/gu)].length, 1, `${name}: one audit call`);
    assert.match(text, new RegExp(`ai_agent_audit_read\\(p_organization_id, p_agent_key, '${name}',`, "u"), name);
    // Audit comes after the target is found (a refused read audits nothing) and before the data is built.
    assert.ok(text.indexOf("ai_agent_audit_read(") > text.indexOf("P0002"), `${name}: after the not-found check`);
  }
  assert.deepEqual(REPLACED_319.filter((name) => name.startsWith("ai_agent_tool_get_")).map((name) => name.slice(14, -3)).sort(), audited);
  // The audit helper: one journal row, service principal of the agent, only agent and tool in after_state; the file has its own action.
  const helper = SOURCE_319.slice(SOURCE_319.indexOf("CREATE FUNCTION platform_private.ai_agent_audit_read("));
  assert.match(helper, /jsonb_build_object\('agentKey', p_agent_key, 'tool', p_tool\)/u);
  assert.match(helper, /WHEN 'get_document_file' THEN 'ai\.agent\.document\.read' ELSE 'ai\.agent\.tool\.read'/u);
  // The action log keeps its row and loses the audit.
  const log = replaced("ai_agent_mcp_log_v1");
  assert.doesNotMatch(log, /ai_agent_audit\(|audit_event_id\s*=|v_audit/u);
  assert.match(log, /INSERT INTO platform_private\.ai_agent_actions/u);
  assert.match(log, /RETURN jsonb_build_object\('actionId', v_action\)/u);
  // No parameter was added to any tool or to the log: the app calls them as before (migration and app can ship in either order).
  for (const name of REPLACED_319) {
    const signature = SOURCE_319.match(new RegExp(`CREATE OR REPLACE FUNCTION platform\\.${name}\\(([^)]*)\\)`, "u"))[1];
    const before = SOURCE.match(new RegExp(`CREATE FUNCTION platform\\.${name}\\(([^)]*)\\)`, "u"))[1];
    assert.equal(signature.replace(/\s+/gu, " "), before.replace(/\s+/gu, " "), `${name}: same parameters`);
  }
  // The migration and its suite carry no secret, address or person.
  assert.doesNotMatch(SOURCE_319, /sk-ant-|Bearer [A-Za-z0-9]|\+996\d{6,}|@gmail\.|@mail\./u);
  assert.doesNotMatch(SUITE_319, /sk-ant-|Bearer [A-Za-z0-9]|@gmail\.|@mail\./u);
  for (const address of SUITE_319.matchAll(/[A-Za-z0-9._-]+@[A-Za-z0-9.-]+/gu)) {
    assert.ok(/\.invalid$|^(true_|false_)?\d+@c\.us$/u.test(address[0]), `unexpected address ${address[0]}`);
  }
  assert.match(SUITE_319, /A319_AI_AGENTS_HARDENING_SUITE_PASSED/u);
});

test("382 audits both dossier reads inside the function, after the target is found, and keeps the consent of 320 untouched", () => {
  const body = (name) => {
    const start = SOURCE_382.indexOf(`CREATE FUNCTION platform.ai_agent_tool_${name}_v1(`);
    assert.notEqual(start, -1, name);
    return SOURCE_382.slice(start, SOURCE_382.indexOf("\n$$;", start));
  };
  for (const name of DOSSIER_TOOLS) {
    const text = body(name);
    assert.equal([...text.matchAll(/ai_agent_audit_read\(/gu)].length, 1, `${name}: one audit call`);
    assert.match(text, new RegExp(`ai_agent_audit_read\\(p_organization_id, p_agent_key, '${name}',`, "u"), name);
    assert.ok(text.indexOf("ai_agent_audit_read(") > text.indexOf("P0002"), `${name}: after the not-found check`);
    assert.ok(text.indexOf("ai_agent_audit_read(") < text.indexOf("_dossier_build("), `${name}: before the data is built`);
    assert.match(text, new RegExp(`ai_agent_tool_begin\\(p_organization_id, p_agent_key, '${name}', p_args\\)`, "u"), `${name}: the shared begin`);
  }
  // The consent is the one definition of 320: the chats are read only behind it, and 382 defines no copy of it.
  assert.match(SOURCE_382, /NOT platform_private\.ai_agent_conversation_ai_allowed\(p_organization_id, v_cv\.id\)/u);
  assert.match(SOURCE_382, /v_chat_allowed := platform_private\.ai_agent_student_ai_allowed\(s\.organization_id, s\.id\)/u);
  assert.doesNotMatch(SOURCE_382, /CREATE (OR REPLACE )?FUNCTION platform_private\.ai_agent_(student|conversation)_ai_allowed/u);
  assert.doesNotMatch(SOURCE_382, /CREATE OR REPLACE FUNCTION/u, "382 replaces no existing body");
  assert.match(SOURCE_382, /GRANT EXECUTE ON FUNCTION\s+platform\.ai_agent_tool_get_lead_dossier_v1\(UUID, TEXT, JSONB\),\s+platform\.ai_agent_tool_get_case_dossier_v1\(UUID, TEXT, JSONB\) TO service_role/u);
  // The ceilings of the contract and the size of the registry rows.
  assert.match(SOURCE_382, /v_ceiling CONSTANT INTEGER := 6000/u);
  assert.match(SOURCE_382, /v_ceiling CONSTANT INTEGER := 11500/u);
  // The migration and its suite carry no secret, address or person.
  assert.doesNotMatch(SOURCE_382, /sk-ant-|Bearer [A-Za-z0-9]|\+996\d{6,}|@gmail\.|@mail\./u);
  const SUITE_382 = readFileSync(new URL("../supabase/tests/platform_ai_agent_dossiers.sql", import.meta.url), "utf8");
  for (const address of SUITE_382.matchAll(/[A-Za-z0-9._-]+@[A-Za-z0-9.-]+/gu)) {
    assert.ok(/\.invalid$|^a\*\*\*@/u.test(address[0]), `unexpected address ${address[0]}`);
  }
  assert.match(SUITE_382, /A382_AI_AGENT_DOSSIERS_SUITE_PASSED/u);
  // The re-run refusal comes before anything is created.
  assert.ok(SOURCE_382.indexOf("a382_already_applied") < SOURCE_382.indexOf("INSERT INTO platform_private.ai_agent_tool_schemas"));
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Migration 320: the student's consent to AI helpers.
// ---------------------------------------------------------------------------------------------------------------------------------

/** The body text between `AS $$` and the closing `$$;` of one function in a migration, the way Postgres stores it in prosrc. */
function functionBody(source, header) {
  const start = source.indexOf(header);
  assert.notEqual(start, -1, header);
  const from = source.indexOf("AS $$", start) + "AS $$".length;
  return source.slice(from, source.indexOf("\n$$;", from) + 1);
}
const md5 = (text) => createHash("md5").update(text, "utf8").digest("hex");

test("320 pins the nineteen bodies it replaces or patches by md5, each the text of the migration that last wrote it", () => {
  const pinned = Object.fromEntries(
    [...SOURCE_320.matchAll(/\('((?:platform|platform_private|platform_ai_agent)\.[a-z0-9_]+\([a-z0-9_.,[\]]*\))', '([0-9a-f]{32})'\)/gu)].map(([, signature, hash]) => [signature, hash]),
  );
  assert.deepEqual(Object.keys(pinned).sort(), [
    "platform.ai_agent_answer_current_v1(uuid,uuid,text)",
    "platform.ai_agent_mcp_file_resolve_v1(text)",
    "platform.ai_agent_memory_v1(uuid,uuid)",
    "platform.ai_agent_ticket_v1(uuid,text,uuid,uuid)",
    "platform.ai_agent_tool_get_case_chat_v1(uuid,text,jsonb)",
    "platform.ai_agent_tool_get_conversation_v1(uuid,text,jsonb)",
    "platform.ai_agent_tool_get_document_file_v1(uuid,text,jsonb)",
    "platform.ai_agent_tool_list_conversations_v1(uuid,text,jsonb)",
    "platform.begin_gemini_proposal(uuid,uuid,uuid,uuid,text,integer,text)",
    "platform.request_gemini_proposal(uuid,uuid,uuid,uuid,text,integer,text,text)",
    "platform_ai_agent.autosend_summary_context_v1(uuid,text,integer)",
    "platform_ai_agent.memory_context_v1(uuid,text,integer)",
    "platform_ai_agent.memory_put_v1(uuid,text,bigint,text,text,uuid,integer,uuid,text)",
    "platform_private.account_deletion_closure(uuid,uuid)",
    "platform_private.ai_autosend_check(platform_private.ai_autosend_log,text,text,bigint[])",
    "platform_private.ai_autosend_reason_ru(text)",
    "platform_private.ai_memory_poke(uuid,boolean,integer)",
    "platform_private.ai_ticket_allowed(platform_private.ai_tickets)",
    "platform_private.document_recognition_require_actor(uuid,uuid,uuid,uuid)",
  ]);
  // Last writer of each: 317 (file resolver and the chat list; neither 318 nor 319 touches them), 319 (the three reads). The closure was
  // written by 280 and extended by 284 and 285 by a fragment edit of the live body (their own-table list), so no file holds its final
  // text: its anchor is proven against a live database by the tamper check of the Postgres script (a pinned md5 of the live body).
  assert.ok(!/FUNCTION platform_private\.account_deletion_closure\(/u.test(SOURCE_315), "315 never rewrote the closure");
  const closureWriters = ["280_platform_account_deletion", "284_platform_student_country_choice", "285_platform_csca_learning_engine"];
  for (const file of closureWriters) {
    assert.ok(readFileSync(new URL(`../supabase/migrations/${file}.sql`, import.meta.url), "utf8").includes("account_deletion_closure"), file);
  }
  assert.ok(!readFileSync(new URL("../supabase/migrations/286_platform_csca_math_part1.sql", import.meta.url), "utf8").includes("account_deletion_closure"));
  for (const name of ["ai_agent_mcp_file_resolve_v1", "ai_agent_tool_list_conversations_v1"]) {
    assert.ok(!SOURCE_318.includes(`FUNCTION platform.${name}(`) && !SOURCE_319.includes(`FUNCTION platform.${name}(`), `${name}: 317 is the last text`);
  }
  assert.match(pinned["platform_private.account_deletion_closure(uuid,uuid)"], /^[0-9a-f]{32}$/u);
  assert.equal(md5(functionBody(SOURCE, "CREATE FUNCTION platform.ai_agent_mcp_file_resolve_v1(")),
    pinned["platform.ai_agent_mcp_file_resolve_v1(text)"], "the file resolver anchor is the 317 text");
  assert.equal(md5(functionBody(SOURCE, "CREATE FUNCTION platform.ai_agent_tool_list_conversations_v1(")),
    pinned["platform.ai_agent_tool_list_conversations_v1(uuid,text,jsonb)"], "the chat list anchor is the 317 text");
  for (const name of ["ai_agent_tool_get_document_file_v1", "ai_agent_tool_get_conversation_v1", "ai_agent_tool_get_case_chat_v1"]) {
    assert.equal(md5(functionBody(SOURCE_319, `CREATE OR REPLACE FUNCTION platform.${name}(`)), pinned[`platform.${name}(uuid,text,jsonb)`],
      `${name}: the anchor is the 319 text`);
  }
  // The thirteen Gemini / recognition anchors: each is the text of the migration that last wrote the function, and no later
  // migration below 320 writes it again (a later edit would move the anchor and this list at once).
  const migrations = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((file) => /^\d{3}_.*\.sql$/u.test(file) && Number(file.slice(0, 3)) < 320).sort();
  const writers = {
    "platform.ai_agent_ticket_v1(uuid,text,uuid,uuid)": "273_platform_ai_agent_lab.sql",
    "platform_private.ai_ticket_allowed(platform_private.ai_tickets)": "273_platform_ai_agent_lab.sql",
    "platform.ai_agent_answer_current_v1(uuid,uuid,text)": "270_platform_ai_agent_answer_sources.sql",
    "platform_private.ai_memory_poke(uuid,boolean,integer)": "274_platform_ai_agent_memory.sql",
    "platform_ai_agent.memory_context_v1(uuid,text,integer)": "274_platform_ai_agent_memory.sql",
    "platform_ai_agent.memory_put_v1(uuid,text,bigint,text,text,uuid,integer,uuid,text)": "274_platform_ai_agent_memory.sql",
    "platform.ai_agent_memory_v1(uuid,uuid)": "274_platform_ai_agent_memory.sql",
    "platform_private.ai_autosend_check(platform_private.ai_autosend_log,text,text,bigint[])": "276_platform_ai_agent_autosend_send_path.sql",
    "platform_private.ai_autosend_reason_ru(text)": "275_platform_ai_agent_autosend_schema.sql",
    "platform_ai_agent.autosend_summary_context_v1(uuid,text,integer)": "277_platform_ai_agent_autosend_rpc.sql",
    "platform_private.document_recognition_require_actor(uuid,uuid,uuid,uuid)": "162_platform_document_recognition_queue.sql",
    "platform.begin_gemini_proposal(uuid,uuid,uuid,uuid,text,integer,text)": "096_platform_provider_workflow_contract.sql",
    "platform.request_gemini_proposal(uuid,uuid,uuid,uuid,text,integer,text,text)": "096_platform_provider_workflow_contract.sql",
  };
  for (const [signature, writer] of Object.entries(writers)) {
    const [schema, rest] = [signature.slice(0, signature.indexOf(".")), signature.slice(signature.indexOf(".") + 1)];
    const header = new RegExp(`CREATE (?:OR REPLACE )?FUNCTION ${schema}\\.${rest.slice(0, rest.indexOf("("))}\\(`, "u");
    const last = migrations.filter((file) => header.test(readFileSync(new URL(`../supabase/migrations/${file}`, import.meta.url), "utf8"))).at(-1);
    assert.equal(last, writer, `${signature}: the last migration that writes it`);
    const text = readFileSync(new URL(`../supabase/migrations/${writer}`, import.meta.url), "utf8");
    const start = text.search(header);
    const from = text.indexOf("AS $$", start) + "AS $$".length;
    // Most bodies end with a line holding `$$;`; the 162 check ends `END $$;` on the same line.
    const end = signature.includes("document_recognition_require_actor") ? text.indexOf("$$;", from) : text.indexOf("\n$$;", from) + 1;
    assert.equal(md5(text.slice(from, end)), pinned[signature], `${signature}: the anchor is the ${writer} text`);
  }
  // The re-run refusal comes before the md5 check (a second apply says "already applied", not "drift").
  assert.ok(SOURCE_320.indexOf("a320_already_applied") < SOURCE_320.indexOf("a320_anchor_drift: % is not the expected definition"));
});

test("320 closes the Gemini and document recognition paths with the same refusal, by fragments that must occur the expected number of times", () => {
  const patched = [...SOURCE_320.matchAll(/SELECT pg_temp\.a320_replace(?:_more)?\('([^']+)',/gu)].map(([, signature]) => signature);
  assert.deepEqual([...new Set(patched)].sort(), [
    "platform.ai_agent_answer_current_v1(uuid,uuid,text)",
    "platform.ai_agent_memory_v1(uuid,uuid)",
    "platform.ai_agent_ticket_v1(uuid,text,uuid,uuid)",
    "platform.begin_gemini_proposal(uuid,uuid,uuid,uuid,text,integer,text)",
    "platform.request_gemini_proposal(uuid,uuid,uuid,uuid,text,integer,text,text)",
    "platform_ai_agent.autosend_summary_context_v1(uuid,text,integer)",
    "platform_ai_agent.memory_context_v1(uuid,text,integer)",
    "platform_ai_agent.memory_put_v1(uuid,text,bigint,text,text,uuid,integer,uuid,text)",
    "platform_private.ai_autosend_check(platform_private.ai_autosend_log,text,text,bigint[])",
    "platform_private.ai_autosend_reason_ru(text)",
    "platform_private.ai_memory_poke(uuid,boolean,integer)",
    "platform_private.ai_ticket_allowed(platform_private.ai_tickets)",
    "platform_private.document_recognition_require_actor(uuid,uuid,uuid,uuid)",
  ].sort());
  // The helper stops the migration when a fragment is not found exactly as often as expected, and when a body already carries the check.
  const helper = SOURCE_320.slice(SOURCE_320.indexOf("CREATE FUNCTION pg_temp.a320_replace("), SOURCE_320.indexOf("CREATE FUNCTION pg_temp.a320_replace_more("));
  assert.match(helper, /matches IS DISTINCT FROM p_count/u);
  assert.match(helper, /strpos\(body, 'ai_agent_conversation_ai_allowed'\) <> 0/u);
  assert.match(helper, /a320_replace_drift/u);
  assert.match(SOURCE_320, /DROP FUNCTION pg_temp\.a320_replace\(TEXT, TEXT, TEXT, INTEGER\);\s+DROP FUNCTION pg_temp\.a320_replace_more\(TEXT, TEXT, TEXT, INTEGER\);/u);
  // Every gate raises the one code with SQLSTATE 42501, and uses the one rule (the student of the chat or of the case).
  const gates = [...SOURCE_320.matchAll(/RAISE EXCEPTION '([a-z_]+)' USING ERRCODE = '42501'/gu)].map(([, code]) => code);
  assert.ok(gates.filter((code) => code === AI_CONSENT_MISSING_CODE).length >= 8, "the ticket, memory put, recognition, two U9, and the tools raise ai_consent_missing");
  assert.equal(SOURCE_320.match(/ai_agent_conversation_ai_allowed\(/gu).length > 12, true);
  assert.match(SOURCE_320, /IF NOT platform_private\.ai_agent_student_ai_allowed\(p_org, p_case\) THEN\s+RAISE EXCEPTION 'ai_consent_missing' USING ERRCODE = '42501';/u);
  // The autoresponder's skip reason is a code the log accepts, with Russian words equal to the TypeScript table; the window's line is one string.
  assert.match(SOURCE_320, /RETURN 'ai_consent_missing';/u);
  const words = SOURCE_320.match(/WHEN 'ai_consent_missing' THEN '([^']+)'/u)[1];
  assert.equal(AI_AUTOSEND_REASON_RU.ai_consent_missing, words);
  assert.ok(words.length <= 200, "the log keeps the reason in at most 200 characters");
  assert.match(AI_CONSENT_MISSING_CODE, /^[a-z][a-z0-9_]{0,63}$/u, "the log accepts the code as a reason code");
  assert.equal(AI_WINDOW_UNAVAILABLE[AI_CONSENT_MISSING_CODE], AI_CONSENT_MISSING_CHAT_LINE);
  // The tests of the database prove each of the paths.
  for (const marker of ["8a. P1", "8b. P3", "8c. P4", "8d. Document recognition", "8e. The legacy Gemini proposals"]) {
    assert.ok(SUITE_320.includes(marker), marker);
  }
});

test("320 carries the shared consent contract: version, statuses, sources, the three RPCs and their grants", () => {
  // One policy version in the database and in the code.
  assert.match(SOURCE_320, new RegExp(`SELECT '${AI_CONSENT_POLICY_VERSION}'::TEXT`, "u"));
  assert.equal(AI_CONSENT_POLICY_VERSION, "2026-10-25");
  const table = SOURCE_320.slice(SOURCE_320.indexOf("CREATE TABLE platform_private.student_ai_consents"), SOURCE_320.indexOf("COMMENT ON TABLE"));
  for (const status of AI_CONSENT_STATUSES) assert.match(table, new RegExp(`'${status}'`, "u"), status);
  // 320 allowed the first two sources; `android` came with migration 355 (its own contract test below).
  for (const source of AI_CONSENT_SOURCES.filter((s) => s !== "android")) assert.match(table, new RegExp(`'${source}'`, "u"), source);
  assert.match(table, /UNIQUE \(organization_id, auth_user_id\)/u, "one current row per organization and Auth user");
  assert.match(table, /auth_user_id UUID NOT NULL REFERENCES auth\.users\(id\) ON DELETE CASCADE/u);
  assert.match(SOURCE_320, /FORCE ROW LEVEL SECURITY/u);
  // The RPC signatures the web and iPhone streams call.
  assert.match(SOURCE_320, /CREATE FUNCTION platform\.portal_ai_consent_get_v1\(\)/u);
  assert.match(SOURCE_320, /CREATE FUNCTION platform\.portal_ai_consent_set_v1\(p_status TEXT, p_policy_version TEXT, p_source TEXT, p_request_id UUID\)/u);
  assert.match(SOURCE_320, /CREATE FUNCTION platform\.staff_student_ai_consent_v1\(p_organization_id UUID, p_student_case_id UUID\)/u);
  assert.match(SOURCE_320, /'status', p_status, 'policyVersion', p_policy_version, 'decidedAt', p_decided_at,\s*'currentPolicyVersion'/u);
  assert.match(SOURCE_320, /GRANT EXECUTE ON FUNCTION\s+platform\.portal_ai_consent_get_v1\(\),\s+platform\.portal_ai_consent_set_v1\(TEXT, TEXT, TEXT, UUID\),\s+platform\.staff_student_ai_consent_v1\(UUID, UUID\)\s+TO authenticated;/u);
  assert.doesNotMatch(SOURCE_320, /GRANT[^;]*(?:service_role|anon|PUBLIC)/u, "nothing is granted to another role");
  // Exactly these functions are created; everything in the tool family is a replacement (grants stay).
  assert.deepEqual([...SOURCE_320.matchAll(/CREATE FUNCTION platform\.([a-z0-9_]+)\(/gu)].map(([, name]) => name).sort(),
    ["portal_ai_consent_get_v1", "portal_ai_consent_set_v1", "staff_student_ai_consent_v1"]);
  assert.deepEqual([...SOURCE_320.matchAll(/CREATE FUNCTION platform_private\.([a-z0-9_]+)\(/gu)].map(([, name]) => name).sort(), [
    "ai_agent_conversation_ai_allowed", "ai_agent_student_ai_allowed", "p7a_safe_audit_actions", "p7a_safe_audit_resource_types",
    "student_ai_consent_org", "student_ai_consent_policy_version", "student_ai_consent_state", "student_case_ai_consent",
  ]);
  assert.deepEqual([...SOURCE_320.matchAll(/CREATE OR REPLACE FUNCTION platform\.([a-z0-9_]+)\(/gu)].map(([, name]) => name).sort(), [
    "ai_agent_mcp_file_resolve_v1", "ai_agent_tool_get_case_chat_v1", "ai_agent_tool_get_conversation_v1",
    "ai_agent_tool_get_document_file_v1", "ai_agent_tool_list_conversations_v1",
  ]);
  // The replaced functions keep their parameters (migration and app can ship in either order).
  for (const name of ["ai_agent_tool_get_case_chat_v1", "ai_agent_tool_get_conversation_v1", "ai_agent_tool_get_document_file_v1", "ai_agent_tool_list_conversations_v1", "ai_agent_mcp_file_resolve_v1"]) {
    const after = SOURCE_320.match(new RegExp(`CREATE OR REPLACE FUNCTION platform\\.${name}\\(([^)]*)\\)`, "u"))[1];
    const before = (SOURCE.match(new RegExp(`CREATE FUNCTION platform\\.${name}\\(([^)]*)\\)`, "u")) ?? [])[1];
    assert.equal(after.replace(/\s+/gu, " "), before.replace(/\s+/gu, " "), `${name}: same parameters`);
  }
});

test("320 asks the question before it serves anything: consent first, then the 319 audit row, then the data", () => {
  const replaced = (name) => functionBody(SOURCE_320, `CREATE OR REPLACE FUNCTION platform.${name}(`);
  // The tools that return a case chat, a file link or a WhatsApp chat refuse with the code and SQLSTATE 42501.
  const guards = {
    ai_agent_tool_get_case_chat_v1: "ai_agent_student_ai_allowed(p_organization_id, s.id)",
    ai_agent_tool_get_document_file_v1: "ai_agent_student_ai_allowed(p_organization_id, v.student_case_id)",
    ai_agent_tool_get_conversation_v1: "ai_agent_conversation_ai_allowed(p_organization_id, cv.id)",
  };
  for (const [name, guard] of Object.entries(guards)) {
    const text = replaced(name);
    assert.equal([...text.matchAll(/RAISE EXCEPTION 'ai_consent_missing' USING ERRCODE = '42501'/gu)].length, 1, `${name}: one refusal`);
    assert.ok(text.includes(`IF NOT platform_private.${guard} THEN`), `${name}: the check is ${guard}`);
    const refusal = text.indexOf("'ai_consent_missing'");
    // After the target is found (an unknown id stays not_found: the consent state of nothing is not disclosed) ...
    assert.ok(refusal > text.indexOf("'not_found'"), `${name}: after the not-found check`);
    // ... and before the audit row, the file grant and every data read.
    assert.ok(refusal < text.indexOf("ai_agent_audit_read("), `${name}: before the read audit`);
    assert.ok(refusal < text.indexOf("jsonb_build_object("), `${name}: before any data is built`);
    assert.equal([...text.matchAll(/ai_agent_audit_read\(/gu)].length, 1, `${name}: the 319 audit stays`);
  }
  const file = replaced("ai_agent_tool_get_document_file_v1");
  assert.ok(file.indexOf("'ai_consent_missing'") < file.indexOf("INSERT INTO platform_private.ai_agent_file_grants"));
  // The list keeps every row and withholds only the text.
  const list = replaced("ai_agent_tool_list_conversations_v1");
  assert.doesNotMatch(list, /'ai_consent_missing'\s+USING/u);
  assert.match(list, /'last_text_preview', CASE WHEN platform_private\.ai_agent_conversation_ai_allowed\(q\.organization_id, q\.id\)\s+THEN left\(q\.last_body, 200\) END/u);
  assert.match(list, /jsonb_build_object\('ai_consent_missing', TRUE\)/u);
  // An issued file link dies with the consent; the refusal rolls back the use count.
  const resolve = replaced("ai_agent_mcp_file_resolve_v1");
  assert.ok(resolve.indexOf("UPDATE platform_private.ai_agent_file_grants") < resolve.indexOf("ai_agent_student_ai_allowed("));
  assert.match(resolve, /ai_agent_student_ai_allowed\(g\.organization_id, \(SELECT v\.student_case_id/u);
  // The code the tools answer with is the contract's, and the same words as the code constant.
  assert.ok(AI_AGENT_TOOL_ERROR_CODES.includes(AI_CONSENT_MISSING_CODE));
  assert.equal(AI_CONSENT_MISSING_CODE, "ai_consent_missing");
});

test("320 decides by the rules of the owner: declined closes, undecided closes only a portal account, a stale version is undecided", () => {
  const helper = functionBody(SOURCE_320, "CREATE FUNCTION platform_private.ai_agent_student_ai_allowed(");
  const order = ["c.status = 'declined' THEN FALSE", "c.status = 'granted' AND c.policy_version = platform_private.student_ai_consent_policy_version() THEN TRUE", "WHEN c.has_portal THEN FALSE", "ELSE TRUE"];
  let at = -1;
  for (const fragment of order) {
    const next = helper.indexOf(fragment);
    assert.ok(next > at, `${fragment} comes in this order`);
    at = next;
  }
  assert.match(helper, /COALESCE\(\(/u, "an unknown case falls to FALSE (fail closed)");
  assert.match(helper, /\), FALSE\)/u);
  // A portal account is an ACTIVE membership with the student role on the case.
  const state = functionBody(SOURCE_320, "CREATE FUNCTION platform_private.student_case_ai_consent(");
  assert.match(state, /m\.id IS NOT NULL AND m\.status = 'active' AND m\."current_role" = 'student'/u);
  // The identity is the one the account deletion resolves (not a copy of its rules).
  assert.match(functionBody(SOURCE_320, "CREATE FUNCTION platform_private.student_ai_consent_org("), /account_deletion_is_staff\(p_auth_user_id\)[\s\S]*account_deletion_subject\(p_auth_user_id\)/u);
  // The decision is idempotent by request id, conflicts on a changed reuse, and writes one journal row per change.
  const set = functionBody(SOURCE_320, "CREATE FUNCTION platform.portal_ai_consent_set_v1(");
  assert.equal([...set.matchAll(/INSERT INTO platform\.audit_events/gu)].length, 1);
  assert.match(set, /'ai_consent_request_conflict' USING ERRCODE = '55000'/u);
  assert.match(set, /pg_advisory_xact_lock\(hashtextextended\('evo:ai-consent-subject:'/u);
  assert.match(set, /CASE p_status WHEN 'granted' THEN 'ai\.consent\.grant' ELSE 'ai\.consent\.decline' END/u);
  assert.match(set, /'system', 'auth:' \|\| uid::TEXT/u);
});

test("320 keeps account deletion automatic for a student with a consent row: the table joins the closure's own list, in one place", () => {
  assert.equal([...SOURCE_280.matchAll(/'platform\.audit_events'\];/gu)].length, 1, "one place in the 280 text");
  assert.ok(SOURCE_320.includes("v_from CONSTANT TEXT := E'''platform.audit_events''];';"));
  assert.ok(SOURCE_320.includes("''platform_private.student_ai_consents''];"));
  assert.match(SOURCE_320, /\) \/ length\(v_from\) <> 1/u, "the fragment must occur exactly once or the migration stops");
  // No guard trigger on the table: the foreign key from auth.users cascades, the erasure deletes the row itself.
  assert.doesNotMatch(SOURCE_320, /CREATE TRIGGER/u);
});

test("320 adds two journal actions and one object type by the rename-and-union wrapper", () => {
  assert.match(SOURCE_320, /RENAME TO p7a_safe_audit_actions_pre_student_ai_consent/u);
  assert.match(SOURCE_320, /RENAME TO p7a_safe_audit_resource_types_pre_student_ai_consent/u);
  assert.match(SOURCE_320, /'ai\.consent\.decline',\s+'ai\.consent\.grant'/u);
  assert.match(SOURCE_320, /'student_ai_consent'\s+\]::TEXT\[\]/u);
});

test("320 and its suite hold no secret, no address and no real person; the suite is hooked into the Postgres script", () => {
  assert.doesNotMatch(SOURCE_320, /sk-ant-|Bearer [A-Za-z0-9]|\+996\d{6,}|@gmail\.|@mail\./u);
  assert.doesNotMatch(SUITE_320, /sk-ant-|Bearer [A-Za-z0-9]|@gmail\.|@mail\./u);
  for (const address of SUITE_320.matchAll(/[A-Za-z0-9._-]+@[A-Za-z0-9.-]+/gu)) {
    assert.ok(/\.invalid$|^(true_|false_)?\d+@c\.us$/u.test(address[0]), `unexpected address ${address[0]}`);
  }
  assert.match(SUITE_320, /A320_STUDENT_AI_CONSENT_SUITE_PASSED/u);
  // The script applies the pre-image tamper check before 320, refuses a second apply and insists on the suite's marker.
  assert.match(TEST_SCRIPT, /\*_platform_student_ai_consent\.sql/u);
  assert.match(TEST_SCRIPT, /a320_anchor_drift/u);
  assert.match(TEST_SCRIPT, /a320_already_applied/u);
  assert.match(TEST_SCRIPT, /platform_student_ai_consent\.sql[\s\S]*A320_STUDENT_AI_CONSENT_SUITE_PASSED/u);
  // The nineteen pinned functions are the nineteen the script tampers with.
  const tampered = TEST_SCRIPT.slice(TEST_SCRIPT.indexOf("for t320_pinned in"), TEST_SCRIPT.indexOf("t320_tamper_log=")).match(/'[a-z0-9_.]+\([a-z0-9_.,[\]]*\)'/gu);
  assert.equal(tampered.length, 19);
  assert.deepEqual([...tampered].map((signature) => signature.slice(1, -1)).sort(),
    [...SOURCE_320.matchAll(/\('((?:platform|platform_private|platform_ai_agent)\.[a-z0-9_]+\([a-z0-9_.,[\]]*\))', '[0-9a-f]{32}'\)/gu)].map(([, signature]) => signature).sort());
});

/* ----------------------------------------------------------------------------------------- 322 */

test("322 adds exactly one function, the one the app calls, closed to everyone but service_role, and changes nothing that exists", () => {
  const created = [...SOURCE_322.matchAll(/CREATE (?:OR REPLACE )?FUNCTION ([a-z_]+\.[a-z0-9_]+)\(/gu)].map(([, name]) => name);
  assert.deepEqual(created, [`platform.${AI_AGENT_DAILY_SPEND_RPC}`], "one new function; nothing replaced");
  assert.doesNotMatch(SOURCE_322, /CREATE TABLE|ALTER TABLE|DROP |CREATE OR REPLACE|CREATE TRIGGER|INSERT INTO|UPDATE platform|DELETE FROM/u, "forward-only, read-only");
  assert.match(SOURCE_322, /SECURITY DEFINER SET search_path = ''/u);
  assert.match(SOURCE_322, /PERFORM platform_private\.require_p2g_service\(\)/u, "the shared service guard comes first");
  assert.match(SOURCE_322, /REVOKE ALL ON FUNCTION platform\.ai_agent_runtime_daily_spend_v1\(uuid, text, timestamp with time zone, integer\)\s+FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent/u);
  assert.match(SOURCE_322, /GRANT EXECUTE ON FUNCTION platform\.ai_agent_runtime_daily_spend_v1\(uuid, text, timestamp with time zone, integer\)\s+TO service_role;/u);
  assert.doesNotMatch(SOURCE_322, /GRANT[^;]*(authenticated|anon)/u);
  // The re-run refusal comes before anything is created.
  assert.ok(SOURCE_322.indexOf("a322_already_applied") < SOURCE_322.indexOf("CREATE FUNCTION"));
  assert.match(SOURCE_322, /NOTIFY pgrst, 'reload schema';\s+COMMIT;/u);
});

test("322 and the app agree: the same time zone, the same open-run window, the same record code, the same function name", () => {
  assert.equal(AI_AGENT_CAP_TIME_ZONE, "Asia/Bishkek");
  assert.equal([...SOURCE_322.matchAll(/'Asia\/Bishkek'/gu)].length, 3, "day, start and end of the day are all Bishkek");
  assert.match(SOURCE_322, new RegExp(`p_open_minutes INTEGER DEFAULT ${AI_AGENT_CAP_OPEN_RUN_WINDOW_MINUTES}\\)`, "u"), "the SQL default window is the app's");
  assert.match(SOURCE_322, /least\(greatest\(COALESCE\(p_open_minutes, 60\), 1\), 1440\)/u);
  assert.equal(AI_AGENT_DAILY_BUDGET_REACHED_CODE, "daily_budget_reached");
  assert.ok(AI_AGENT_DAILY_BUDGET_REACHED_CODE.length <= 64, "fits error_code");
  // The suite proves the same code and day key through the real reserve / update path.
  assert.match(SUITE_322, /daily_budget_reached/u);
  assert.match(SUITE_322, /wacap:2026-10-26/u);
  // The run statuses the function counts as "in work" exist in the contract.
  for (const status of ["starting", "running"]) assert.ok(AI_AGENT_RUN_STATUSES.includes(status), status);
  assert.ok(AI_AGENT_RUN_STATUSES.includes("budget_reached"), "the record uses the existing stopped-by-limit status");
  // Nothing of the frozen contract was edited for this: the function is not one of its names.
  assert.ok(!Object.values(AI_AGENT_RUNTIME_RPC).includes(AI_AGENT_DAILY_SPEND_RPC));
});

test("322 adds up every status and trigger of the asked agent in the Bishkek day, and lists only starting / running runs of that agent", () => {
  const body = functionBody(SOURCE_322, "CREATE FUNCTION platform.ai_agent_runtime_daily_spend_v1(");
  assert.match(body, /v_day := \(v_now AT TIME ZONE 'Asia\/Bishkek'\)::DATE;/u);
  assert.match(body, /v_from := v_day::TIMESTAMP AT TIME ZONE 'Asia\/Bishkek';/u);
  assert.match(body, /v_to := \(v_day \+ 1\)::TIMESTAMP AT TIME ZONE 'Asia\/Bishkek';/u);
  assert.match(body, /r\.started_at >= v_from AND r\.started_at < v_to/u, "[00:00; next 00:00) - the edge at 00:00:00 is the new day");
  const spend = body.slice(body.indexOf("SELECT COALESCE(sum(r.cost_cents)"), body.indexOf("SELECT COALESCE(jsonb_agg"));
  assert.doesNotMatch(spend, /status|trigger_kind/u, "no status or trigger filter on the spend: the limit is the agent's");
  assert.match(spend, /r\.organization_id = p_organization_id AND r\.agent_key = p_key/u);
  const open = body.slice(body.indexOf("SELECT COALESCE(jsonb_agg"));
  assert.match(open, /x\.organization_id = p_organization_id AND x\.agent_key = p_key AND x\.status IN \('starting', 'running'\)/u);
  assert.match(open, /LIMIT 50/u);
  // A run in work holds its reserve whatever its age: its cost is written only at closing, so an age cut-off from "now"
  // would let a late closing open the cap. The window counts back from the start of the Bishkek day, and the kind is listed.
  assert.match(open, /x\.started_at >= v_from - make_interval\(mins => v_minutes\)/u);
  assert.doesNotMatch(open, /v_now - make_interval|clock_timestamp|interval '/iu, "no age cut-off measured from the moment of the call");
  assert.match(open, /'triggerKind', o\.trigger_kind/u);
  assert.match(SOURCE_322, /any age|ЛЮБОГО возраста/u, "the header states the rule");
});

test("322 and its suite hold no secret, no address and no real person; the suite is hooked into the Postgres script", () => {
  assert.doesNotMatch(SOURCE_322, /sk-ant-|Bearer [A-Za-z0-9]|\+996\d{6,}|@gmail\.|@mail\./u);
  assert.doesNotMatch(SUITE_322, /sk-ant-|Bearer [A-Za-z0-9]|\+996\d{6,}|@gmail\.|@mail\.|@[a-z0-9-]+\.[a-z]/u);
  assert.match(SUITE_322, /A322_AI_AGENTS_DAILY_SPEND_SUITE_PASSED/u);
  assert.match(SUITE_322, /ROLLBACK;\s*$/u, "the suite leaves nothing behind");
  assert.match(TEST_SCRIPT, /\*_platform_ai_agents_daily_spend\.sql/u);
  assert.match(TEST_SCRIPT, /a322_already_applied/u);
  assert.match(TEST_SCRIPT, /platform_ai_agents_daily_spend\.sql[\s\S]*A322_AI_AGENTS_DAILY_SPEND_SUITE_PASSED/u);
  // The suite and the hook sit after 320's and inside the migration loop.
  assert.ok(TEST_SCRIPT.indexOf("*_platform_ai_agents_daily_spend.sql") > TEST_SCRIPT.indexOf("A320_STUDENT_AI_CONSENT_SUITE_PASSED"));
  assert.ok(TEST_SCRIPT.indexOf("*_platform_ai_agents_daily_spend.sql") < TEST_SCRIPT.indexOf('done < <(\n  cd "$repo_root"\n  find supabase/migrations'));
});

test("355 widens the consent source list to the app's sources, drift-safe, and the shared constant matches it", () => {
  const sources = [...AI_CONSENT_SOURCES];
  assert.deepEqual(sources, ["portal_web", "ios", "android"]);
  const list = sources.map((x) => `'${x}'`).join(", ");
  assert.ok(SOURCE_355.includes(`CHECK (source IN (${list}))`), "the constraint lists exactly the shared sources");
  assert.ok(SOURCE_355.includes(`p_source NOT IN (${list.replaceAll("'", "''")})`), "the RPC guard (a quoted fragment) lists exactly the shared sources");
  assert.match(SOURCE_355, /a355_already_applied/u);
  assert.match(SOURCE_355, /a355_replace_drift/u);
  // The replaced fragment is the one 320 wrote; 320 itself is not edited.
  assert.ok(SOURCE_320.includes("p_source NOT IN ('portal_web', 'ios')"));
  assert.doesNotMatch(SOURCE_355, /\bGRANT\b|\bREVOKE\b|CREATE FUNCTION/u, "grants, owner and search_path come from CREATE OR REPLACE");
});

test("381 adds the 25th tool and the company facts, closed to every API role, without touching what exists", () => {
  const tool = AI_AGENT_TOOLS.find((candidate) => candidate.name === "get_company_facts");
  assert.ok(tool, "the contract names the tool");
  assert.equal(tool.rpc, "ai_agent_tool_get_company_facts_v1");
  assert.equal(tool.kind, "read");
  assert.equal(tool.audit, "none");
  assert.deepEqual(
    [...SOURCE_381.matchAll(/CREATE FUNCTION platform\.([a-z0-9_]+)\(/gu)].map(([, name]) => name).sort(),
    ["ai_agent_tool_get_company_facts_v1", "ai_company_facts_list_v1", "ai_company_facts_retire_v1", "ai_company_facts_save_v1"],
  );
  assert.match(SOURCE_381, /ALTER TABLE platform_private\.company_facts FORCE ROW LEVEL SECURITY;/u);
  assert.match(SOURCE_381, /REVOKE ALL ON TABLE platform_private\.company_facts\s+FROM PUBLIC, anon, authenticated, service_role/u);
  assert.doesNotMatch(SOURCE_381, /CREATE POLICY|GRANT (SELECT|INSERT|UPDATE|DELETE|ALL)/u, "no policy and no table grant");
  // Rights: reading is `ai.agent.use`, writing is `ai.agent.manage`, the tool begins like every other tool.
  assert.match(functionBody(SOURCE_381, "CREATE FUNCTION platform.ai_company_facts_list_v1("), /ai_staff_actor\(p_organization_id, 'ai\.agent\.use'\)/u);
  assert.match(functionBody(SOURCE_381, "CREATE FUNCTION platform.ai_company_facts_save_v1("), /ai_staff_actor\(p_organization_id, 'ai\.agent\.manage'\)/u);
  assert.match(functionBody(SOURCE_381, "CREATE FUNCTION platform.ai_company_facts_retire_v1("), /ai_staff_actor\(p_organization_id, 'ai\.agent\.manage'\)/u);
  const toolBody = functionBody(SOURCE_381, "CREATE FUNCTION platform.ai_agent_tool_get_company_facts_v1(");
  assert.match(toolBody, /ai_agent_tool_begin\(p_organization_id, p_agent_key, 'get_company_facts', p_args\)/u);
  assert.match(toolBody, /f\.status = 'active' AND \(f\.valid_until IS NULL OR f\.valid_until >= v_today\)/u, "only active, unexpired facts");
  assert.match(SOURCE_381, /AT TIME ZONE 'Asia\/Bishkek'\)::DATE/u, "today is the Bishkek day");
  assert.match(SOURCE_381, /GRANT EXECUTE ON FUNCTION platform\.ai_agent_tool_get_company_facts_v1\(UUID, TEXT, JSONB\) TO service_role;/u);
  // The limits of the contract and the table agree.
  assert.match(SOURCE_381, /char_length\(statement_ru\) BETWEEN 1 AND 1500/u);
  assert.equal(tool.inputSchema.properties.limit.maximum, 50);
  assert.deepEqual(tool.inputSchema.properties.audience.enum, ["client", "internal", "both"]);
  assert.ok(SOURCE_381.includes("topic ~ '^[a-z0-9]+(\\.[a-z0-9_-]+)+$'"), "the topic shape is checked in the table");
});

test("381 keeps one active row per organization, topic and audience, and a version chain", () => {
  assert.match(SOURCE_381, /CREATE UNIQUE INDEX company_facts_active_key ON platform_private\.company_facts \(organization_id, topic, audience\)\s+WHERE status = 'active';/u);
  assert.match(SOURCE_381, /supersedes_id UUID REFERENCES platform_private\.company_facts\(id\)/u);
  const save = functionBody(SOURCE_381, "CREATE FUNCTION platform.ai_company_facts_save_v1(");
  assert.match(save, /SET status = 'retired'/u, "the old version is retired");
  assert.match(save, /company_fact_verification_required/u, "a changed text needs «Проверено»");
  assert.match(save, /company_fact_stale/u);
  assert.match(save, /'ai\.fact\.change', 'ai_company_fact'/u, "one journal row, in the same transaction");
  assert.doesNotMatch(save, /statement_ru[^;]*audit|jsonb_build_object\([^)]*'statementRu'/u, "the journal never carries the text");
});

test("381 seeds every organization once from the agent instructions, without personal data", () => {
  assert.match(SOURCE_381, /ON CONFLICT \(organization_id, topic, audience\) WHERE status = 'active' DO NOTHING/u);
  assert.match(SOURCE_381, /SELECT platform_private\.company_facts_seed\(o\.id\) FROM platform\.organizations o;/u);
  const seed = JSON.parse(/\$seed\$(\[.*?\])\$seed\$/su.exec(SOURCE_381)[1]);
  assert.ok(seed.length >= 60);
  const keys = new Set(seed.map((row) => `${row.topic}|${row.audience}`));
  assert.equal(keys.size, seed.length, "no duplicate topic and audience");
  for (const row of seed) {
    assert.match(row.topic, /^[a-z0-9]+(\.[a-z0-9_-]+)+$/u, row.topic);
    assert.ok(row.statement_ru.length >= 10 && row.statement_ru.length <= 1500, row.topic);
    assert.match(row.source_ref, /^src\/content\/ai-agents\/((sales|curator-cn|curator-my|director)\/(role|rules)|_shared\/preamble)\.md#.+/u, row.topic);
    assert.match(row.verified_at, /^\d{4}-\d{2}-\d{2}$/u);
    assert.ok(row.topic.startsWith("promise.") ? row.valid_until === null : row.valid_until >= row.verified_at, `${row.topic}: rules have no expiry, data has one`);
    assert.doesNotMatch(row.statement_ru, /sk-ant-|\+996\d|@[a-z0-9-]+\.[a-z]|https?:\/\//iu, `${row.topic} holds no contact or secret`);
  }
  const bySat = seed.find((row) => row.topic === "course.sat.group");
  assert.match(bySat.statement_ru, /299/u);
  assert.match(bySat.statement_ru, /10 недель/u);
  assert.match(seed.find((row) => row.topic === "course.ielts.group").statement_ru, /249.*8 недель|8 недель.*249/su);
  // Every file the seed cites is a real instruction file, and every section it cites is a real heading of it,
  // except the four sections whose data moved into the facts when the instructions were thinned (source_ref is provenance
  // and a migration is never rewritten).
  const movedToFacts = new Set([
    "src/content/ai-agents/curator-cn/rules.md#Выезд: чек-листы",
    "src/content/ai-agents/curator-cn/rules.md#Документы: 16 пунктов и что проверять",
    "src/content/ai-agents/curator-cn/rules.md#Календарь набора на сентябрь 2027",
    "src/content/ai-agents/curator-my/rules.md#Базовый пакет документов (для всех университетов)",
  ]);
  // 01.01.2027: разделы запретов переехали из преамбулы в общие запреты; посев не переписывается.
  const movedToProhibitions = new Set(["Нельзя обещать и выдумывать", "Красные линии"]);
  for (const row of seed) {
    const [cited, heading] = row.source_ref.split("#");
    const file = cited.endsWith("_shared/preamble.md") && movedToProhibitions.has(heading) ? cited.replace("preamble.md", "prohibitions.md") : cited;
    const text = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    const present = text.split("\n").some((line) => /^#{1,4} /u.test(line) && line.replace(/^#+ /u, "").trim() === heading);
    assert.ok(present || movedToFacts.has(row.source_ref), `${row.topic}: «${heading}» is a heading of ${file}`);
    if (movedToFacts.has(row.source_ref)) assert.equal(present, false, `${row.source_ref}: the data moved to facts, the old heading is gone`);
  }
  assert.doesNotMatch(SOURCE_381, /sk-ant-|Bearer [A-Za-z0-9]/u);
});

test("381 suite: marker, rollback, no secret, no address, no real person; hooked into the Postgres script", () => {
  assert.doesNotMatch(SUITE_381, /sk-ant-|Bearer [A-Za-z0-9]|\+996\d{6,}|@gmail\.|@mail\./u);
  assert.match(SUITE_381, /A381_COMPANY_FACTS_SUITE_PASSED/u);
  assert.match(SUITE_381, /ROLLBACK;\s*$/u, "the suite leaves nothing behind");
  assert.match(TEST_SCRIPT, /\*_platform_company_facts\.sql/u);
  assert.match(TEST_SCRIPT, /a381_already_applied/u);
  assert.match(TEST_SCRIPT, /platform_company_facts\.sql[\s\S]*A381_COMPANY_FACTS_SUITE_PASSED/u);
  assert.ok(TEST_SCRIPT.indexOf("*_platform_company_facts.sql") > TEST_SCRIPT.indexOf("A322_AI_AGENTS_DAILY_SPEND_SUITE_PASSED"));
  assert.ok(TEST_SCRIPT.indexOf("*_platform_company_facts.sql") < TEST_SCRIPT.indexOf('done < <(\n  cd "$repo_root"\n  find supabase/migrations'));
});

// Кто может вызвать отчёт и какие числа он даёт, проверяет сам SQL-набор; здесь только то, что цепочка его запускает.
test("admissions report suite: marker, rollback, no secret, no address; hooked into the Postgres chain right after its migration", () => {
  assert.match(SOURCE_ADMISSIONS, /admissions_report_already_applied/u);
  assert.match(SUITE_ADMISSIONS, /ADMISSIONS_REPORT_SUITE_PASSED/u);
  assert.match(SUITE_ADMISSIONS, /ROLLBACK;\s*$/u, "the suite leaves nothing behind");
  for (const source of [SOURCE_ADMISSIONS, SUITE_ADMISSIONS]) {
    assert.doesNotMatch(source, /sk-ant-|Bearer [A-Za-z0-9]|@gmail\.|@mail\./u);
  }
  assert.match(TEST_SCRIPT, /\*_platform_ai_agent_admissions_report\.sql/u);
  assert.match(TEST_SCRIPT, /admissions_report_already_applied/u);
  assert.match(TEST_SCRIPT, /platform_ai_agent_admissions_report\.sql[\s\S]*ADMISSIONS_REPORT_SUITE_PASSED/u);
  assert.ok(TEST_SCRIPT.indexOf("*_platform_ai_agent_admissions_report.sql") < TEST_SCRIPT.indexOf('done < <(\n  cd "$repo_root"\n  find supabase/migrations'));
  // Блок стоит после обычного применения миграции: раньше него «повторное» применение было бы первым и цепочка падала.
  const apply = TEST_SCRIPT.indexOf('\n    -f "/workspace/$migration"\n');
  assert.ok(apply > 0 && TEST_SCRIPT.indexOf("*_platform_ai_agent_admissions_report.sql") > apply);
});

const SUITE_CURATOR = readFileSync(new URL("../supabase/tests/platform_ai_agent_curator_tools.sql", import.meta.url), "utf8");

test("curator tools suite: marker, rollback, no secret, no address, no real person; hooked into the Postgres script", () => {
  assert.doesNotMatch(SOURCE_CURATOR, /sk-ant-|Bearer [A-Za-z0-9]|\+996\d{6,}|@gmail\.|@mail\./u);
  assert.doesNotMatch(SUITE_CURATOR, /sk-ant-|Bearer [A-Za-z0-9]|\+996\d{6,}|@gmail\.|@mail\./u);
  assert.match(SUITE_CURATOR, /CURATOR_TOOLS_SUITE_PASSED/u);
  assert.match(SUITE_CURATOR, /ROLLBACK;\s*$/u, "the suite leaves nothing behind");
  assert.match(TEST_SCRIPT, /\*_platform_ai_agent_curator_tools\.sql/u);
  assert.match(TEST_SCRIPT, /curator_tools_already_applied/u);
  assert.match(TEST_SCRIPT, /platform_ai_agent_curator_tools\.sql[\s\S]*CURATOR_TOOLS_SUITE_PASSED/u);
  // After the last earlier block and inside the migration loop: additions only, so the fast boundary run stays possible.
  assert.ok(TEST_SCRIPT.indexOf("*_platform_ai_agent_curator_tools.sql") > TEST_SCRIPT.indexOf("CHINA_ENTRY_STAGE_SUITE_PASSED"));
  assert.ok(TEST_SCRIPT.indexOf("*_platform_ai_agent_curator_tools.sql") < TEST_SCRIPT.indexOf('done < <(\n  cd "$repo_root"\n  find supabase/migrations'));
});

// Степень заявки из предложения агента — тем же правилом, что в приложении.
test("a proposed university application gets the same degree word as the app's catalog adapter", () => {
  const statement = /v_degree := CASE ([\s\S]*?) END;/u.exec(SOURCE_CURATOR)?.[1] ?? "";
  const degrees = new Map([...statement.matchAll(/WHEN v_program ->> 'level' = '([a-z]+)' THEN '([a-z]+)'/gu)]
    .map(([, level, degree]) => [level, degree]));
  const kept = /IN \(([^)]*)\) THEN v_program ->> 'level'/u.exec(statement)?.[1] ?? "";
  for (const [, level] of kept.matchAll(/'([a-z]+)'/gu)) degrees.set(level, level);
  assert.deepEqual(Object.fromEntries(degrees),
    Object.fromEntries(UNIVERSITY_LEVELS.map((level) => [level, catalogApplicationDegree(level)])));
});

// Шаг доски предлагается только тот, что есть на доске страны дела: база повторяет файлы досок (CLAUDE.md, «уровень 1»).
test("the database's board steps are exactly the admissions board files, country by country", () => {
  const migrations = new URL("../supabase/migrations/", import.meta.url);
  const defining = readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()
    .map((name) => readFileSync(new URL(name, migrations), "utf8"))
    .filter((source) => source.includes("FUNCTION platform_private.admissions_board_stages("));
  assert.ok(defining.length > 0, "a migration defines platform_private.admissions_board_stages");
  const from = defining.at(-1);
  const body = from.slice(from.indexOf("FUNCTION platform_private.admissions_board_stages("));
  const sql = body.slice(0, body.indexOf("\n$$;"));
  const stepsOf = (list) => [...list.matchAll(/'([a-z_]+)'/gu)].map(([, key]) => key);
  const branches = new Map([...sql.matchAll(/WHEN '([A-Z]{2})' THEN ARRAY\[([^\]]*)\]/gu)].map(([, code, list]) => [code, stepsOf(list)]));
  assert.deepEqual([...branches.keys()].sort(), [...ADMISSIONS_PIPELINE_DIRECTIONS].sort(), "one branch per board");
  for (const board of ADMISSIONS_PIPELINE_DIRECTIONS) {
    assert.deepEqual(branches.get(board), pipelineStepsFor(board).map((step) => step.key), board);
  }
  const fallback = /ELSE ARRAY\[([^\]]*)\]/u.exec(sql);
  assert.deepEqual(stepsOf(fallback?.[1] ?? ""), pipelineStepsFor(null).map((step) => step.key), "unknown country: the common board");
});

// Ночной режим «Помощника» через Wazzup: новые причины пропуска и код выключенного канала живут и в базе, и в интерфейсе.
// Миграция ищется по названию (её номер временный).
test("the night mode's new skip reasons and the channel-off code are the same in the database and in the interface", () => {
  const directory = new URL("../supabase/migrations/", import.meta.url);
  const migration = (suffix) => readFileSync(new URL(readdirSync(directory).find((name) => name.endsWith(suffix)), directory), "utf8");
  const added = (source) => {
    const start = source.search(/SELECT pg_temp\.a\d+_replace\('platform_private\.ai_autosend_reason_ru\(text\)'/u);
    assert.notEqual(start, -1, "the migration extends the skip reasons");
    const words = source.slice(start, source.indexOf("ELSE 'Пропущено агентом'$new$", start));
    const pairs = [...words.matchAll(/WHEN '([a-z0-9_]+)' THEN '([^']+)'/gu)].map(([, code, text]) => [code, text]);
    for (const [code, text] of pairs) assert.equal(AI_AUTOSEND_REASON_RU[code], text, code);
    return pairs.map(([code]) => code).sort();
  };
  const source = migration("_platform_ai_autosend_wazzup.sql");
  assert.deepEqual(added(source),
    ["agents_off", "auto_send_off", "b2b_chat", "channel_down", "channel_off", "duplicate_of_unresolved", "instagram_comment",
      "student_chat"]);
  assert.deepEqual(added(migration("_platform_ai_autosend_packages.sql")), ["answer_not_sent", "package_unavailable", "previous_part"]);
  assert.match(source, new RegExp(`RAISE EXCEPTION '${AI_CHANNEL_OFF_CODE}' USING ERRCODE = '42501'`, "u"));
  // Окно называет ту же причину, что журнал, и добавляет, кто включает канал.
  assert.ok(AI_WINDOW_UNAVAILABLE[AI_CHANNEL_OFF_CODE].startsWith(AI_AUTOSEND_REASON_RU.channel_off + "."));
});
