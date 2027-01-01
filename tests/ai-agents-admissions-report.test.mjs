/*
 * «Отчёт ОЗО» (инструмент admissions_report): то, что видит агент. База (миграция) отдаёт числа и постоянные коды, а
 * приложение переводит коды в слова экранов CRM. Быстрые тесты без сети и базы:
 *   node --conditions=react-server --experimental-strip-types --test tests/ai-agents-admissions-report.test.mjs
 * Сам подсчёт и права проверяет supabase/tests/platform_ai_agent_admissions_report.sql в прогоне миграций.
 * Все имена, вузы и числа здесь выдуманы.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import test from "node:test";

import { AI_AGENT_KEYS, AI_AGENT_LIMITS, AI_AGENT_TOOLS } from "../src/lib/ai-agents/contract.ts";
import { AI_AGENT_TOOL_GRANTS } from "../src/content/ai-agents/tool-grants.generated.ts";
import { presentAdmissionsReport } from "../src/lib/ai-agents/admissions-report.ts";
import { createAiAgentsMcpHandler } from "../src/lib/server/ai-agents/mcp-server.ts";
import { pipelineStepsFor, stageLabel } from "../src/lib/admissions-pipeline-steps.ts";
import { ADMISSIONS_PIPELINE_STAGES } from "../src/lib/platform-admissions-pipeline-contract.ts";
import { staffDirectionLabel, studyCountryName } from "../src/lib/study-countries.ts";
import { applicationStatus, caseCloseOutcome } from "../src/lib/v3/wording.ts";

const CASE_ID = "88800000-0000-4000-8000-000000000001";
const CURATOR_ID = "88800000-0000-4000-8000-0000000000c1";

function caseRow(overrides = {}) {
  return {
    case_id: CASE_ID, student_name: "Алия Примерова", direction: "CN", country: "CN", stage: "new",
    curator_name: "Айгуль Тестова", days_without_action: 20, last_action_on: "2026-12-11", days_in_stage: 40,
    stage_since_known: true, has_next_step: false, documents_missing: 2, documents_on_correction: 1,
    documents_waiting_review: 0, documents_total: 5, overdue_tasks: 0, ...overrides,
  };
}

function movement(overrides = {}) {
  return { new_cases: 2, closed: 1, closed_by_outcome: { enrolled: 1 }, stage_moves: 3, staff_actions: 7, ...overrides };
}

function databaseReport() {
  return {
    today: "2026-12-31",
    period: { from: "2026-12-25", to: "2026-12-31" },
    filters: { direction: "CN", country: "CN", curator_id: CURATOR_ID, curator_name: "Айгуль Тестова", stale_days: 14, deadline_days: 14 },
    totals: { active_cases: 9, stale: 1 },
    by_stage: [
      { direction: "CN", country: "CN", stage: "new", cases: 2, stale: 1, in_stage_30_days_or_more: 1, max_days_in_stage: 41 },
      { direction: "CN", country: "CN", stage: "documents", cases: 3, stale: 1, in_stage_30_days_or_more: 0, max_days_in_stage: 12 },
      { direction: "EUROPE", country: "IT", stage: "ddv", cases: 1, stale: 0, in_stage_30_days_or_more: 0, max_days_in_stage: 4 },
      { direction: "EUROPE", country: "CZ", stage: "confirmed", cases: 1, stale: 0, in_stage_30_days_or_more: 0, max_days_in_stage: 8 },
      { direction: null, country: null, stage: "visa", cases: 1, stale: 0, in_stage_30_days_or_more: 0, max_days_in_stage: 3 },
    ],
    pending_items: [{ case_id: CASE_ID, student_name: "Бек Учебный", direction: "MY", country: "MY", days_since_case_created: 40 }],
    closed_items: [
      { case_id: CASE_ID, student_name: "Алия Примерова", curator_name: "Айгуль Тестова", direction: "CN", country: "CN", outcome: "enrolled", on: "2026-12-29" },
      { case_id: CASE_ID, student_name: "Бек Учебный", curator_name: null, direction: "MY", country: "MY", outcome: "unknown", on: "2026-12-28" },
    ],
    stale_cases: [caseRow()],
    without_next_step_items: [caseRow({ direction: "MY", country: "MY", stage: "documents" })],
    longest_in_stage: [caseRow({ direction: "MY", country: "MY", stage: "visa" })],
    documents: {
      items_total: 5,
      waiting_items: [{ case_id: CASE_ID, student_name: "Алия Примерова", curator_name: null, direction: "CN", country: "CN", files_waiting: 1 }],
      correction_items: [{ case_id: CASE_ID, student_name: "Бек Учебный", curator_name: "Айгуль Тестова", direction: "MY", country: "MY", days_since_returned: 3 }],
      missing_items: [{ case_id: CASE_ID, student_name: "Бек Учебный", curator_name: "Айгуль Тестова", direction: "MY", country: "MY", stage: "visa", items_missing: 2 }],
      without_list_items: [{ case_id: CASE_ID, student_name: "Алия Примерова", curator_name: "Айгуль Тестова", direction: "CN", country: "CN", stage: "new" }],
    },
    deadlines: {
      overdue: 1,
      overdue_items: [{ kind: "task", due_on: "2026-12-30", case_id: CASE_ID, student_name: "Алия Примерова", title: "Собрать справку" }],
      upcoming_items: [
        { kind: "document", due_on: "2027-01-02", case_id: CASE_ID, student_name: "Алия Примерова", title: null },
        { kind: "application", due_on: "2027-01-05", case_id: CASE_ID, student_name: "Алия Примерова", title: "Тестовый университет" },
      ],
      passports_expiring: 2,
      passport_items: [
        { kind: "passport_expiry", due_on: "2027-01-09", days_left: 9, case_id: CASE_ID, student_name: "Алия Примерова",
          curator_name: "Айгуль Тестова", direction: "CN", country: "CN", source: "anketa_unconfirmed" },
        { kind: "visa_expiry", due_on: "2027-03-01", days_left: 60, case_id: CASE_ID, student_name: "Бек Учебный",
          curator_name: "Айгуль Тестова", direction: "MY", country: "MY", source: "visa_record" },
      ],
    },
    applications: {
      by_status: { offer: 2, submitted: 1, rejected: 1 },
      waiting_items: [{ case_id: CASE_ID, student_name: "Алия Примерова", institution: "Тестовый университет", days_since_submitted: 9 }],
      answers_in_period: [{ case_id: CASE_ID, student_name: "Алия Примерова", institution: "Тестовый университет", result: "offer", on: "2026-12-29" }],
    },
    visa_and_departure: {
      at_visa_stage: 1,
      items: [{ case_id: CASE_ID, student_name: "Бек Учебный", curator_name: "Айгуль Тестова", direction: "MY", country: "MY",
        stage: "visa", days_in_stage: 4, visa_documents_total: 3, visa_documents_missing: 2,
        visa_documents_missing_names: ["Фото на визу", "Медсправка"], passport_expires_on: "2027-01-21", passport_confirmed: true },
      { case_id: CASE_ID, student_name: "Алия Примерова", curator_name: "Айгуль Тестова", direction: "CN", country: "CN",
        stage: "visa", days_in_stage: 2, visa_documents_total: 0, visa_documents_missing: 0, visa_documents_on_correction: 0,
        visa_documents_waiting_review: 0, visa_documents_missing_names: [], passport_expires_on: null, passport_confirmed: null }],
      arrived_items: [{ case_id: CASE_ID, student_name: "Алия Примерова", curator_name: "Айгуль Тестова", direction: "CN", country: "CN", days_in_stage: 30 }],
    },
    portal: {
      open: 4,
      never_signed_in_items: [{ case_id: CASE_ID, student_name: "Бек Учебный", curator_name: "Айгуль Тестова", days_since_portal_opened: 80 }],
      not_open_items: [{ case_id: CASE_ID, student_name: "Алия Примерова", curator_name: "Айгуль Тестова", direction: "CN", country: "CN", stage: "new" }],
      waiting_reply_items: [{ case_id: CASE_ID, student_name: "Бек Учебный", curator_name: "Айгуль Тестова", direction: "MY", country: "MY" }],
    },
    movement: movement(),
    previous_movement: movement({ closed_by_outcome: { unknown: 1 } }),
    curators: [{ curator_id: CURATOR_ID, name: "Айгуль Тестова", cases: 9, by_direction: { CN: 6, MY: 3 }, stale: 2 }],
    data_gaps: { cases_without_next_step: 4 },
  };
}

test("the report speaks in the words of the CRM screens, not in database keys", () => {
  const report = presentAdmissionsReport(databaseReport());

  assert.deepEqual(report.filters.direction, staffDirectionLabel("CN"));
  assert.equal(report.filters.country, studyCountryName("CN", "ru"));
  assert.equal(report.filters.curator_name, "Айгуль Т.");
  assert.equal(report.filters.curator_id, CURATOR_ID, "ids stay: the agent asks follow-up questions with them");

  const [stale] = report.stale_cases;
  assert.equal(stale.student_name, "Алия П.");
  assert.equal(stale.curator_name, "Айгуль Т.");
  assert.equal(stale.direction, staffDirectionLabel("CN"));
  assert.equal(stale.country, studyCountryName("CN", "ru"));
  // China has no «Новые» column: the card stands in the nearest column of its board.
  assert.equal(stale.stage, stageLabel("new", "CN"));
  assert.equal(stale.days_without_action, 20, "numbers are left as the database counted them");
  assert.equal(report.longest_in_stage[0].stage, stageLabel("visa", "MY"));
  assert.equal(report.documents.waiting_items[0].curator_name, null, "an empty curator stays empty, never invented");

  for (const list of [report.without_next_step_items, report.documents.correction_items, report.documents.waiting_items,
    report.documents.missing_items, report.documents.without_list_items, report.visa_and_departure.items,
    report.visa_and_departure.arrived_items, report.portal.not_open_items, report.portal.waiting_reply_items]) {
    const [row] = list;
    assert.match(row.student_name, /^\S+ \S\.$/u);
    assert.doesNotMatch(row.country, /^[A-Z]{2}$/u, "a country is a word, not the code");
  }
  assert.equal(report.visa_and_departure.items[0].stage, stageLabel("visa", "MY"));
  assert.equal(report.visa_and_departure.items[0].visa_documents_missing, 2);
  assert.equal(report.documents.missing_items[0].stage, stageLabel("visa", "MY"));

  assert.equal(report.applications.by_status[applicationStatus("offer")], 2);
  assert.equal(report.applications.answers_in_period[0].result, applicationStatus("offer"));
  assert.equal(report.movement.closed_by_outcome[caseCloseOutcome("enrolled")], 1);
  assert.equal(Object.values(report.previous_movement.closed_by_outcome)[0], 1);
  assert.equal("unknown" in report.previous_movement.closed_by_outcome, false);
  assert.equal(report.portal.never_signed_in_items[0].student_name, "Бек У.");
  assert.equal(report.pending_items[0].student_name, "Бек У.");
  assert.equal(report.pending_items[0].country, studyCountryName("MY", "ru"));
  assert.equal(report.closed_items[0].outcome, caseCloseOutcome("enrolled"));
  assert.doesNotMatch(report.closed_items[1].outcome, /^[a-z_]+$/u, "an outcome that was not recorded is said in words");
  assert.equal(report.closed_items[1].curator_name, null);
  assert.deepEqual(report.visa_and_departure.items[0].visa_documents_missing_names, ["Фото на визу", "Медсправка"]);
  // A case whose list has no visa items must not read as «nothing missing».
  const [, empty] = report.visa_and_departure.items;
  assert.match(empty.visa_documents, /нет пунктов/u);
  for (const counter of ["visa_documents_total", "visa_documents_missing", "visa_documents_missing_names"]) assert.equal(counter in empty, false);
  // Паспорт у дела на визе виден всегда: дата с тем, проверена ли она, или прямо «даты нет».
  const [withPassport] = report.visa_and_departure.items;
  assert.equal(withPassport.passport_expires_on, "2027-01-21");
  assert.doesNotMatch(withPassport.passport_source, /^[a-z_]+$/u);
  assert.doesNotMatch(empty.passport_expires_on, /^\d{4}-/u);
  assert.equal("passport_source" in empty, false);
  for (const row of report.visa_and_departure.items) assert.equal("passport_confirmed" in row, false);
  assert.equal(report.curators[0].name, "Айгуль Т.");
  assert.deepEqual(report.curators[0].by_direction, { [staffDirectionLabel("CN")]: 6, [staffDirectionLabel("MY")]: 3 });

  const kinds = [...report.deadlines.overdue_items, ...report.deadlines.upcoming_items, ...report.deadlines.passport_items]
    .map((item) => item.kind);
  assert.equal(new Set(kinds).size, 5, "five different kinds of deadlines stay different");
  for (const kind of kinds) assert.doesNotMatch(kind, /^[a-z_]+$/u, "a kind is never the database key");
  assert.equal("title" in report.deadlines.upcoming_items[0], false, "an empty title is not passed on");
  const sources = report.deadlines.passport_items.map((item) => item.source);
  assert.equal(new Set(sources).size, 2, "the anketa and an old visa record are told apart");
  for (const source of sources) assert.doesNotMatch(source, /^[a-z_]+$/u, "a source is said in words");
  assert.equal(report.deadlines.passport_items[0].student_name, "Алия П.");
  // A date that has passed reads as past, not as «is about to».
  const [past] = presentAdmissionsReport({ ...databaseReport(), deadlines: { passport_items: [
    { kind: "passport_expiry", due_on: "2026-12-25", days_left: -6, case_id: CASE_ID, source: "anketa" },
  ] } }).deadlines.passport_items;
  assert.notEqual(past.kind, report.deadlines.passport_items[0].kind, "expired and expiring differ");
  assert.deepEqual(report.cut_lists, []);
});

test("stages add up to the columns of each board; a case without a direction is named as such", () => {
  const { by_stage: stages, boards } = presentAdmissionsReport(databaseReport());
  const china = stages.filter((row) => row.direction === staffDirectionLabel("CN"));
  // new and documents are the same column of the China board: one row with the sums and the longest stay.
  assert.equal(china.length, 1);
  assert.deepEqual(china[0], {
    direction: staffDirectionLabel("CN"), board: studyCountryName("CN", "ru"), stage: stageLabel("documents", "CN"),
    cases: 5, stale: 2, in_stage_30_days_or_more: 1, max_days_in_stage: 41,
  });
  // Every board with cases lists all its columns in board order, the empty ones too.
  assert.deepEqual(boards.find((item) => item.board === studyCountryName("CN", "ru")).columns,
    pipelineStepsFor("CN").map((step) => step.label));
  assert.equal(new Set(boards.map((item) => item.board)).size, boards.length);
  assert.deepEqual([...new Set(stages.map((row) => row.board))], boards.map((item) => item.board));
  // Europe: Italy and the Czech Republic keep their own boards.
  const europe = stages.filter((row) => row.direction === staffDirectionLabel("EUROPE"));
  assert.deepEqual(europe.map((row) => row.board).sort(), [studyCountryName("CZ", "ru"), studyCountryName("IT", "ru")].sort());
  assert.equal(europe.find((row) => row.board === studyCountryName("IT", "ru")).stage, stageLabel("ddv", "IT"));
  const unknown = stages.find((row) => row.direction !== staffDirectionLabel("CN") && row.direction !== staffDirectionLabel("EUROPE"));
  assert.equal(unknown.cases, 1);
  assert.doesNotMatch(unknown.direction, /^[a-z_]*$/u);
  assert.equal(stages.reduce((sum, row) => sum + row.cases, 0), 8, "no case is lost while merging");
});

test("the caveats travel with the numbers: a day that is not over, cases off the board, lists that were cut", () => {
  const notesOf = (change) => {
    const data = databaseReport();
    change(data);
    return presentAdmissionsReport(data).notes;
  };
  const base = notesOf((data) => { data.period = { from: "2026-12-18", to: "2026-12-24" }; });
  assert.ok(base.length >= 3 && base.every((note) => typeof note === "string" && note.length > 20));
  // «Сегодня» входит в период: отчёт говорит, что день ещё не закончен.
  assert.equal(notesOf(() => {}).length, base.length + 1);
  const hidden = notesOf((data) => { data.period = { from: "2026-12-18", to: "2026-12-24" }; data.totals.hidden_from_board = 7; });
  assert.equal(hidden.length, base.length + 1);
  assert.ok(hidden.some((note) => note.includes("7")), "the number of hidden cases is in the caveat");
  assert.equal(notesOf((data) => { data.period = { from: "2026-12-18", to: "2026-12-24" }; data.totals.stale = 37; }).length, base.length + 1);
});

test("waiting cases without a sale are a caveat in words, not a number next to those waiting for handover", () => {
  const data = databaseReport();
  data.totals = { ...data.totals, pending_cases: 1, pending_without_sale: 3 };
  const report = presentAdmissionsReport(data);
  assert.equal("pending_without_sale" in report.totals, false);
  assert.equal(report.totals.pending_cases, 1);
  assert.ok(report.notes.some((note) => note.includes("без продажи") && note.includes("3")));
  assert.equal(data.totals.pending_without_sale, 3, "the database answer itself is not changed");
  const none = presentAdmissionsReport({ ...databaseReport(), totals: { pending_without_sale: 0 } });
  assert.equal(none.notes.some((note) => note.includes("без продажи")), false);
});

test("a list shorter than its count is named as cut, with how many are shown and how many there are", () => {
  const data = databaseReport();
  data.totals = { ...data.totals, stale: 37, without_next_step: 1 };
  data.deadlines = { ...data.deadlines, overdue: 1, due_today: 1, upcoming: 3 };
  data.portal = { ...data.portal, not_open: 12 };
  data.totals.pending_cases = 4;
  data.movement = movement({ closed: 5 });
  data.deadlines = { ...data.deadlines, passports_expired: 2, passports_expiring: 3 };
  const { cut_lists: cut } = presentAdmissionsReport(data);
  assert.deepEqual(cut.find((item) => item.list === "stale_cases"), { list: "stale_cases", shown: 1, total: 37 });
  // Ближайшие сроки считаются вместе с сегодняшними.
  assert.deepEqual(cut.find((item) => item.list === "deadlines.upcoming_items"), { list: "deadlines.upcoming_items", shown: 2, total: 4 });
  assert.deepEqual(cut.find((item) => item.list === "portal.not_open_items"), { list: "portal.not_open_items", shown: 1, total: 12 });
  assert.deepEqual(cut.find((item) => item.list === "pending_items"), { list: "pending_items", shown: 1, total: 4 });
  assert.deepEqual(cut.find((item) => item.list === "closed_items"), { list: "closed_items", shown: 2, total: 5 });
  // Кончившиеся и кончающиеся сроки стоят в одном списке: всего их столько, сколько тех и других вместе.
  assert.deepEqual(cut.find((item) => item.list === "deadlines.passport_items"), { list: "deadlines.passport_items", shown: 2, total: 5 });
  for (const complete of ["without_next_step_items", "deadlines.overdue_items"]) {
    assert.equal(cut.some((item) => item.list === complete), false, `${complete} is complete`);
  }
});

test("an answer that is not a report is returned as it is", () => {
  for (const value of [null, "forbidden", 7, []]) assert.equal(presentAdmissionsReport(value), value);
});

test("only the director is granted the company-wide report", () => {
  for (const key of AI_AGENT_KEYS) {
    assert.equal(AI_AGENT_TOOL_GRANTS[key].includes("admissions_report"), key === "director", key);
  }
});

/* ------------------------------------------------------- через MCP-сервер */

const TOKEN = randomBytes(32).toString("base64url");
const ORG = "88800000-0000-4000-8000-000000000002";

function mcp(agentKey, data = databaseReport()) {
  const calls = [];
  const handler = createAiAgentsMcpHandler({
    environment: { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321", EVO_PLATFORM_SUPABASE_SECRET_KEY: "sb_secret_admissions_test_key_0001" },
    log: () => {},
    mcpOrigin: () => "https://crm.example.test",
    createServiceClient: () => ({
      schema: () => ({
        rpc: (functionName, args) => {
          calls.push({ functionName, args });
          if (functionName === "ai_agent_mcp_auth_v1") {
            const tokenMatches = args.p_token_sha256 === createHash("sha256").update(TOKEN).digest("hex");
            return Promise.resolve({ data: tokenMatches ? { organizationId: ORG, agentKey, title: "Тестовый агент", direction: null, enabled: true, autoSend: false } : null, error: null });
          }
          if (functionName === "ai_agent_mcp_log_v1") return Promise.resolve({ data: { actionId: 1 }, error: null });
          if (functionName === "ai_agent_mcp_scope_check_v1") return Promise.resolve({ data: { scoped: false, allowed: true, reason: null }, error: null });
          return Promise.resolve({ data, error: null });
        },
      }),
    }),
  });
  const callTool = async (args) => {
    const response = await handler(new Request("http://localhost/api/mcp/v1", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}`, "x-evo-mcp-ip": "160.79.104.10" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "admissions_report", arguments: args } }),
    }));
    const json = await response.json();
    return { isError: json.result.isError, body: JSON.parse(json.result.content[0].text) };
  };
  return { callTool, calls };
}

test("the director calls the tool through MCP: the database gets validated arguments, the agent gets CRM words", async () => {
  const { callTool, calls } = mcp("director");
  const { isError, body } = await callTool({ country: "CN" });
  assert.equal(isError, false);
  assert.equal(body.stale_cases[0].stage, stageLabel("new", "CN"));
  assert.equal(body.stale_cases[0].student_name, "Алия П.");
  const toolCall = calls.find((call) => call.functionName === "ai_agent_tool_admissions_report_v1");
  assert.deepEqual(toolCall.args, { p_organization_id: ORG, p_agent_key: "director", p_args: { country: "CN", stale_days: 14, deadline_days: 14, limit: 10 } });
});

test("another agent is refused before the database is asked for the report", async () => {
  const { callTool, calls } = mcp("curator-cn");
  const { isError } = await callTool({});
  assert.equal(isError, true);
  assert.equal(calls.some((call) => call.functionName === "ai_agent_tool_admissions_report_v1"), false);
});

/**
 * Самый полный ответ базы: каждый список на максимуме `limit`, поля строк — как отдаёт функция базы, названия на пределе базы
 * (120 символов), все страны и все этапы воронки, кураторов с запасом. Числа равны длинам списков: до укладки всё полно.
 */
function fullReport(limit) {
  const long = "Учебный университет международных программ и проектов в городе Примерске ".repeat(2).slice(0, 120);
  const who = { case_id: CASE_ID, student_name: "Константин Длиннофамильный", curator_name: "Александра Тестовая", direction: "EUROPE", country: "CZ" };
  const list = (extra = {}) => Array.from({ length: limit }, () => ({ ...who, ...extra }));
  const cases = () => list({
    stage: "ready_to_submit", days_without_action: 120, last_action_on: "2026-08-11", days_in_stage: 140, stage_since_known: false,
    has_next_step: false, documents_missing: 12, documents_on_correction: 3, documents_waiting_review: 11, documents_total: 27,
    overdue_tasks: 4, hidden_from_board: true,
  });
  const countries = ["CN", "MY", "AE", "TR", "IT", "CZ", "PL", "AT", "DE"];
  const directions = { CN: "CN", MY: "MY", AE: "AE", TR: "TR" };
  return {
    ...databaseReport(),
    totals: { active_cases: 500, pending_cases: limit, stale: limit, without_next_step: limit, waiting_for_staff_reply_in_portal_chat: limit },
    pending_items: list({ days_since_case_created: 140 }),
    closed_items: list({ outcome: "enrolled", on: "2026-12-29" }),
    movement: movement({ closed: limit }),
    by_stage: countries.flatMap((country) => ADMISSIONS_PIPELINE_STAGES.map((stage) => ({ direction: directions[country] ?? "EUROPE",
      country, stage, cases: 40, stale: 12, in_stage_30_days_or_more: 9, max_days_in_stage: 210 }))),
    stale_cases: cases(),
    without_next_step_items: cases(),
    longest_in_stage: cases(),
    documents: {
      cases_with_missing: limit, cases_without_list: limit, cases_on_correction: limit, cases_waiting_review: limit,
      waiting_items: list({ files_waiting: 11, unsorted_imports: 9, oldest_days: 120 }),
      correction_items: list({ items_on_correction: 3, days_since_returned: 40 }),
      missing_items: list({ stage: "documents", items_missing: 12, items_total: 27, days_in_stage: 140, stage_since_known: false }),
      without_list_items: list({ stage: "documents", days_in_work: 140 }),
    },
    deadlines: {
      overdue: limit, due_today: 0, upcoming: limit, passports_expiring: limit,
      overdue_items: list({ kind: "application", due_on: "2026-12-01", days_overdue: 30, title: long }),
      upcoming_items: list({ kind: "document", due_on: "2027-01-10", days_left: 10, title: long }),
      passport_items: list({ kind: "entry_visa_expiry", due_on: "2027-03-10", days_left: 70, source: "visa_record" }),
    },
    applications: {
      waiting_answer: limit, answers_total: limit,
      waiting_items: list({ institution: long, program: long, days_since_submitted: 120 }),
      answers_in_period: list({ institution: long, result: "offer", on: "2026-12-29" }),
    },
    visa_and_departure: {
      at_visa_stage: limit, arrived: limit,
      items: list({ stage: "visa", days_in_stage: 140, stage_since_known: false, days_without_action: 120, visa_documents_total: 6,
        passport_expires_on: "2027-03-10", passport_confirmed: false,
        visa_documents_missing: 8, visa_documents_on_correction: 1, visa_documents_waiting_review: 1,
        visa_documents_missing_names: Array.from({ length: 8 }, () => long.slice(0, 80)) }),
      arrived_items: list({ days_in_stage: 140, stage_since_known: false }),
    },
    portal: {
      never_signed_in: limit, not_open: limit,
      never_signed_in_items: list({ days_since_portal_opened: 140 }),
      not_open_items: list({ stage: "documents", days_in_work: 140 }),
      waiting_reply_items: list({ days_since_last_message: 40 }),
    },
    curators: Array.from({ length: 12 }, (_, index) => ({ curator_id: CURATOR_ID, name: `Куратор Номер${index}`, cases: 40,
      by_direction: { CN: 20, MY: 20 }, stale: 12, without_next_step: 30, overdue_tasks: 9, cases_with_overdue_tasks: 7,
      in_stage_30_days_or_more: 20, documents_waiting_review: 44, documents_on_correction: 3, documents_missing: 120,
      cases_without_document_list: 4, portal_never_signed_in: 11, own_actions_in_period: 240, own_cases_touched_in_period: 31,
      others_actions_on_own_cases_in_period: 2, documents_reviewed_in_period: 150, tasks_done_in_period: 12,
      stage_moves_in_period: 18, previous_period_own_actions: 210, previous_period_stage_moves: 11,
      previous_period_documents_reviewed: 130, last_own_action_on: "2026-12-30" })),
  };
}

test("the largest report is fitted into the tool output budget by the app, which names what it shortened", async () => {
  const limit = AI_AGENT_TOOLS.find((tool) => tool.name === "admissions_report").inputSchema.properties.limit.maximum;
  const data = fullReport(limit);
  const whole = presentAdmissionsReport(data, Number.MAX_SAFE_INTEGER);
  assert.ok(JSON.stringify(whole).length > AI_AGENT_LIMITS.toolOutputMaxChars, "the fixture really does not fit");
  assert.deepEqual(whole.cut_lists, [], "before fitting every list is complete");

  const { callTool } = mcp("director", data);
  const { isError, body } = await callTool({ limit });
  assert.equal(isError, false);
  assert.equal(body.truncated, undefined, "the MCP server did not have to drop rows");
  assert.equal(body.curators.length, whole.curators.length, "curators are never dropped");
  assert.equal(body.by_stage.length, whole.by_stage.length, "stage columns are never dropped");
  // Укорачивание названо в оговорках: про неполные списки и про то, что отчёт не помещался.
  assert.equal(body.notes.length, whole.notes.length + 2);
  const cut = new Map(body.cut_lists.map((item) => [item.list, item]));
  assert.ok(cut.size > 0);
  for (const [list, item] of cut) {
    const [first, second] = list.split(".");
    const rows = second === undefined ? body[first] : body[first][second];
    assert.equal(rows.length, item.shown, `${list}: cut_lists says what is shown`);
    assert.equal(item.total, limit, `${list}: and how many there are`);
  }
  // Короткие списки не трогаются: убираются строки только самых тяжёлых.
  assert.equal(body.portal.waiting_reply_items.length, limit);
  assert.ok(body.stale_cases.length >= 1);
});
