// «Предложения агента» в деле (документ, сроки, вуз, этап): разбор ответов базы, слова строки, чтение и решение,
// серверное действие с его воротами и кнопка в шапке. Проверяется код приложения на подставной базе; SQL и права
// базы — supabase/tests/platform_ai_agent_curator_tools.sql. Все имена, вузы и тексты выдуманы.
//
// node --conditions=react-server --experimental-strip-types --test tests/agent-proposals.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

import {
  agentProposalStatusFromRpcError,
  parseAgentCaseProposals,
  parseAgentProposalDecided,
} from "../src/lib/agent-proposals-contract.ts";
import { decideAgentProposal, readAgentCaseProposals } from "../src/lib/platform-agent-proposals.ts";
import { agentProposalView } from "../src/lib/v3/agent-proposal-view.ts";
import { agentProposalOutcome } from "../src/lib/v3/wording.ts";
import { ORG, REQ_ID, actor, fakeRpc } from "./ai-agents-fakes.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CASE = "70000000-0000-4000-8000-000000000001";
const id = (n) => `81000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const item = (kind, detail, extra = {}) => ({
  suggestion_id: id(extra.n ?? 1), kind, agent_title: "Куратор Китай", reason: "Почему агент это предлагает", created_at: "2026-12-31T06:00:00+00:00",
  detail: { current: true, ...detail },
});
const REVIEW = item("document_review", { slot_label: "Паспорт", decision: "correction_required", remark: "Переснимите страницу с фото целиком." }, { n: 1 });
const DEADLINE = item("document_deadline", { due_on: "2027-01-14", slot_labels: ["Паспорт", "Аттестат", "Фото"] }, { n: 2 });
const UNIVERSITY = item("university", { institution_name: "Тестовый университет Бета", program_name: "Computer Science", degree: "bachelor", country: "CN" }, { n: 3 });
const STAGE = item("stage", { stage: "ready_to_submit", from_stage: "documents", country: "CN" }, { n: 4 });

test("ответ базы: каждый вид разбирается, незнакомый вид пропущен, испорченная запись — «не прочитано», а не «пусто»", () => {
  const proposals = parseAgentCaseProposals([REVIEW, DEADLINE, UNIVERSITY, STAGE, item("new_kind_from_the_future", {}, { n: 5 })]);
  assert.deepEqual(proposals.map((proposal) => proposal.kind), ["document_review", "document_deadline", "university", "stage"]);
  assert.equal(proposals[0].remark, "Переснимите страницу с фото целиком.");
  assert.deepEqual(proposals[1].slotLabels, ["Паспорт", "Аттестат", "Фото"]);
  assert.deepEqual(parseAgentCaseProposals([]), []);
  for (const bad of [null, {}, "x", [null], [item("stage", { stage: "visa" })], [item("university", { institution_name: "Вуз" })],
    [item("document_review", { slot_label: "Паспорт", decision: "maybe" })], [item("document_deadline", { due_on: "14.01.2027", slot_labels: [] })],
    [{ ...STAGE, suggestion_id: "nope" }], [{ ...STAGE, reason: "" }]]) {
    assert.equal(parseAgentCaseProposals(bad), null, JSON.stringify(bad));
  }
});

test("длинные названия в пределах базы читаются: один пункт не прячет все предложения", () => {
  const long = (length) => "д".repeat(length);
  const proposals = parseAgentCaseProposals([
    item("document_review", { slot_label: long(500), decision: "approved" }, { n: 1 }),
    item("document_deadline", { due_on: "2027-01-14", slot_labels: [long(500), "Фото"] }, { n: 2 }),
    item("university", { institution_name: long(300), program_name: long(300), degree: "phd", country: "CN" }, { n: 3 }),
  ]);
  assert.equal(proposals.length, 3);
  assert.equal(agentProposalView(proposals[2]).note, `${long(300)} · Докторантура · Китай`);
});

test("строка предложения говорит словами: этапы — подписи доски страны, замечание — студенту, ключей на экране нет", () => {
  const [review, deadline, university, stage] = parseAgentCaseProposals([REVIEW, DEADLINE, UNIVERSITY, STAGE]).map(agentProposalView);
  assert.equal(review.title, "Вернуть на исправление: «Паспорт»");
  assert.equal(review.note, "Замечание студенту: Переснимите страницу с фото целиком.");
  assert.deepEqual([deadline.title, deadline.dueOn, deadline.note], ["Срок документов до", "2027-01-14", "«Паспорт», «Аттестат» и ещё 1"]);
  assert.equal(university.title, "Добавить вуз в «Подготовку»: Тестовый университет Бета");
  assert.equal(university.note, "Computer Science · Бакалавриат · Китай");
  assert.match(stage.title, /^Перевести дело: «[^»]+» → «[^»]+»$/u);
  assert.doesNotMatch(stage.title, /documents|ready_to_submit/u);
  assert.equal(stage.blocked, null);
  const approve = agentProposalView(parseAgentCaseProposals([item("document_review", { slot_label: "Фото", decision: "approved" })])[0]);
  assert.deepEqual([approve.title, approve.note], ["Принять документ: «Фото»", null]);
});

test("этапа нет на доске страны или дело уже другое — принять нельзя, остаётся «Не то»", () => {
  // У Китая шесть шагов, «Виза» среди них есть, а «Страховки» нет.
  const offBoard = agentProposalView(parseAgentCaseProposals([item("stage", { stage: "insurance", from_stage: "documents", country: "CN" })])[0]);
  assert.equal(offBoard.blocked, "Такого этапа нет на доске этой страны.");
  const outdated = agentProposalView(parseAgentCaseProposals([item("document_deadline", { due_on: "2027-01-14", slot_labels: ["Паспорт"], current: false })])[0]);
  assert.equal(outdated.blocked, "Дело уже изменилось — принять нельзя.");
});

test("ошибки базы становятся честными итогами; у каждого итога есть слова", () => {
  for (const [error, status] of [
    [{ code: "42501", message: "Student case is unavailable" }, "forbidden"],
    [{ code: "55000", message: "agent_suggestion_not_pending" }, "gone"],
    [{ code: "55000", message: "agent_suggestion_stale" }, "stale"],
    [{ code: "PT409", message: "admissions_version_conflict" }, "stale"],
    [{ code: "55000", message: "Only the current submitted document version can be reviewed" }, "stale"],
    [{ code: "55000", message: "Negative document review requires one live Student Portal recipient" }, "notification_unavailable"],
    [{ code: "55000", message: "A verified ClamAV proof is required for approval" }, "file_unavailable"],
    [{ code: "22023", message: "case_next_action_request_conflict" }, "request_conflict"],
    [{ code: "22023", message: "agent_suggestion_invalid" }, "invalid"],
    [{ code: "57014", message: "timeout" }, "unavailable"],
    [null, "unavailable"],
  ]) assert.equal(agentProposalStatusFromRpcError(error), status, JSON.stringify(error));
  for (const kind of ["document_review", "document_deadline", "university", "stage"]) assert.ok(agentProposalOutcome("accepted", kind)?.length > 5, kind);
  for (const status of ["dismissed", "forbidden", "preview", "invalid", "off_board", "stale", "gone", "request_conflict", "file_unavailable",
    "notification_unavailable", "unavailable"]) assert.ok(agentProposalOutcome(status)?.length > 5, status);
  assert.deepEqual([parseAgentProposalDecided({ status: "accepted" }), parseAgentProposalDecided({ status: "dismissed" }), parseAgentProposalDecided({ status: "pending" }), parseAgentProposalDecided(null)],
    ["accepted", "dismissed", null, null]);
});

test("чтение и решение: имена и аргументы RPC; отказ — forbidden, сбой и непонятная форма — не «пусто» и не «принято»", async () => {
  const fake = fakeRpc({ agent_case_proposals_v1: () => ({ data: [STAGE] }) });
  const read = await readAgentCaseProposals(actor(), CASE, fake.client);
  assert.deepEqual([read.kind, read.proposals.length], ["ready", 1]);
  assert.deepEqual(fake.called("agent_case_proposals_v1")[0].args, { p_organization_id: ORG, p_student_case_id: CASE });
  for (const [answer, kind] of [[{ error: { code: "42501" } }, "forbidden"], [{ error: { code: "XX000" } }, "unavailable"], [{ data: {} }, "unavailable"]]) {
    assert.equal((await readAgentCaseProposals(actor(), CASE, fakeRpc({ agent_case_proposals_v1: () => answer }).client)).kind, kind);
  }
  const decide = fakeRpc({ agent_proposal_decide_v1: () => ({ data: { status: "accepted" } }) });
  assert.equal(await decideAgentProposal(actor(), { suggestionId: id(1), decision: "accept", dismissReason: "не должно уйти", requestId: REQ_ID }, decide.client), "accepted");
  assert.deepEqual(decide.called("agent_proposal_decide_v1")[0].args, { p_organization_id: ORG, p_suggestion_id: id(1), p_decision: "accept", p_dismiss_reason: null, p_request_id: REQ_ID });
  const odd = fakeRpc({ agent_proposal_decide_v1: () => ({ data: { surprise: true } }) });
  await assert.rejects(decideAgentProposal(actor(), { suggestionId: id(1), decision: "dismiss", dismissReason: null, requestId: REQ_ID }, odd.client), { status: "unavailable" });
});

/* ------------------------------------- настоящее серверное действие (подменены только вход, база и кеш Next) */

const BOUNDARIES = {
  "next-cache": "export function revalidatePath(path) { globalThis.__proposals.revalidated.push(path); }",
  "platform-auth": "export async function resolvePlatformActor() { return { status: \"authenticated\", actor: globalThis.__proposals.actor }; }",
  "supabase-server": "export async function createSupabaseServerClient() { return globalThis.__proposals.staff.client; }",
};
let actions;
async function loadActions() {
  if (actions) return actions;
  const dir = mkdtempSync(join(tmpdir(), "agent-proposals-"));
  try {
    writeFileSync(join(dir, "entry.ts"), `export * from ${JSON.stringify(join(ROOT, "src/lib/platform-agent-proposals-actions.ts"))};`);
    const outfile = join(dir, "out.cjs");
    await build({
      entryPoints: [join(dir, "entry.ts")], outfile, bundle: true, platform: "node", format: "cjs", tsconfig: join(ROOT, "tsconfig.json"),
      absWorkingDir: ROOT, nodePaths: [join(ROOT, "node_modules")], logLevel: "silent",
      plugins: [{
        name: "boundaries",
        setup(b) {
          b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
          b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "", loader: "js" }));
          const boundary = (filter, name) => b.onResolve({ filter }, () => ({ path: name, namespace: "boundary" }));
          boundary(/^next\/cache$/, "next-cache");
          boundary(/(^|\/)platform-auth(\.ts)?$/, "platform-auth");
          boundary(/(^|\/)supabase\/server(\.ts)?$/, "supabase-server");
          b.onLoad({ filter: /.*/, namespace: "boundary" }, (args) => ({ contents: BOUNDARIES[args.path], loader: "js" }));
        },
      }],
    });
    actions = createRequire(import.meta.url)(outfile);
    return actions;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const curator = (extra = {}) => ({ ...actor(), permissionKeys: ["case.update.append", "document.review", "application.manage"], ...extra });
const form = (fields) => { const data = new FormData(); for (const [key, value] of Object.entries(fields)) data.set(key, value); return data; };
const FIELDS = { suggestion_id: id(4), student_case_id: CASE, decision: "accept", dismiss_reason: "", request_id: REQ_ID };

async function decideAs(who, fields = FIELDS, handlers = {}) {
  const run = (await loadActions()).decideAgentProposalAction;
  const staff = fakeRpc({ agent_case_proposals_v1: () => ({ data: [STAGE] }), agent_proposal_decide_v1: () => ({ data: { status: "accepted" } }), ...handlers });
  globalThis.__proposals = { actor: who, staff, revalidated: [] };
  const state = await run({ status: "idle", requestId: REQ_ID, message: null }, form(fields));
  return { state, staff, revalidated: globalThis.__proposals.revalidated };
}

test("действие: принятие идёт решением базы, страница перечитывается, слова — по виду предложения", async () => {
  const { state, staff, revalidated } = await decideAs(curator());
  assert.deepEqual([state.status, state.message], ["accepted", "Дело переведено на этап."]);
  assert.equal(staff.called("agent_proposal_decide_v1").length, 1);
  assert.ok(revalidated.includes("/profile"));
});

test("действие: этап не с доски страны не принимается, а «Не то» для него проходит", async () => {
  const offBoard = { agent_case_proposals_v1: () => ({ data: [item("stage", { stage: "insurance", from_stage: "documents", country: "CN" }, { n: 4 })] }) };
  const refused = await decideAs(curator(), FIELDS, offBoard);
  assert.equal(refused.state.status, "off_board");
  assert.equal(refused.staff.called("agent_proposal_decide_v1").length, 0);
  const dismissed = await decideAs(curator(), { ...FIELDS, decision: "dismiss", dismiss_reason: "Дело ещё не готово" },
    { ...offBoard, agent_proposal_decide_v1: () => ({ data: { status: "dismissed" } }) });
  assert.equal(dismissed.state.status, "dismissed");
  assert.equal(dismissed.staff.called("agent_proposal_decide_v1")[0].args.p_dismiss_reason, "Дело ещё не готово");
});

test("действие: просмотр роли, режим просмотра, чужие права и кривая форма до базы не доходят", async () => {
  for (const [who, status] of [
    [curator({ systemRole: "admin", presentationRole: "sales" }), "preview"],
    [curator({ viewOnly: true }), "preview"],
    [curator({ systemRole: null, permissionKeys: ["lead.read"] }), "forbidden"],
  ]) {
    const { state, staff } = await decideAs(who);
    assert.equal(state.status, status);
    assert.equal(staff.calls.length, 0, status);
  }
  for (const fields of [{ ...FIELDS, decision: "maybe" }, { ...FIELDS, suggestion_id: "x" }, { ...FIELDS, dismiss_reason: "причина при «Принять»" },
    { ...FIELDS, decision: "dismiss", dismiss_reason: "a".repeat(301) }]) {
    const { state, staff } = await decideAs(curator(), fields);
    assert.equal(state.status, "invalid", JSON.stringify(fields));
    assert.equal(staff.calls.length, 0);
  }
});

test("действие: повтор после потерянного ответа отдаёт прежнюю квитанцию, а чужое решение или замена — «уже обработано»", async () => {
  const closed = { agent_case_proposals_v1: () => ({ data: [] }) };
  const replayed = await decideAs(curator(), FIELDS, closed);
  assert.deepEqual([replayed.state.status, replayed.state.message], ["accepted", "Принято."]);
  assert.equal(replayed.staff.called("agent_proposal_decide_v1")[0].args.p_request_id, REQ_ID);
  const gone = await decideAs(curator(), FIELDS, { ...closed,
    agent_proposal_decide_v1: () => ({ error: { code: "55000", message: "agent_suggestion_not_pending" } }) });
  assert.equal(gone.state.status, "gone");
});

test("действие: отказ базы — права, непонятный ответ — прежний id запроса", async () => {
  assert.equal((await decideAs(curator(), FIELDS, { agent_proposal_decide_v1: () => ({ error: { code: "42501" } }) })).state.status, "forbidden");
  const unknown = await decideAs(curator(), FIELDS, { agent_proposal_decide_v1: () => ({ data: { nonsense: true } }) });
  assert.deepEqual([unknown.state.status, unknown.state.requestId], ["unavailable", REQ_ID]);
});

/* ------------------------------------------------------------------ кнопка в шапке */

async function renderProposals(props) {
  const dir = mkdtempSync(join(tmpdir(), "agent-proposals-ui-"));
  try {
    writeFileSync(join(dir, "entry.tsx"), [
      "import { renderToStaticMarkup } from \"react-dom/server\";",
      `import { AgentProposals } from ${JSON.stringify(join(ROOT, "src/components/staff/profile/AgentProposals.tsx"))};`,
      "export const html = (props) => renderToStaticMarkup(<AgentProposals {...props} />);",
    ].join("\n"));
    const outfile = join(dir, "out.cjs");
    await build({
      entryPoints: [join(dir, "entry.tsx")], outfile, bundle: true, platform: "node", format: "cjs", tsconfig: join(ROOT, "tsconfig.json"),
      absWorkingDir: ROOT, nodePaths: [join(ROOT, "node_modules")], logLevel: "silent", jsx: "automatic",
      plugins: [{
        name: "no-server",
        setup(b) {
          b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
          b.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "next-navigation", namespace: "stub" }));
          b.onResolve({ filter: /platform-agent-proposals-actions$/ }, () => ({ path: "actions", namespace: "stub" }));
          b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "", loader: "js" }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
            contents: args.path === "actions" ? "export async function decideAgentProposalAction() { return null; }" : "export function useRouter() { return { refresh() {} }; }",
            loader: "js",
          }));
        },
      }],
    });
    return createRequire(import.meta.url)(outfile).html(props);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("шапка дела: есть предложения — кнопка с числом; нет — пусто; сбой чтения сказан словами", async () => {
  const views = parseAgentCaseProposals([REVIEW, DEADLINE]).map(agentProposalView);
  const base = { studentCaseId: CASE, today: "2026-12-31", editable: true, unread: false };
  const two = await renderProposals({ ...base, proposals: views });
  assert.match(two, /data-testid="v3-agent-proposals-open"[^>]*>Предложения агента: 2</u);
  assert.equal(await renderProposals({ ...base, proposals: [] }), "");
  assert.match(await renderProposals({ ...base, proposals: [], unread: true }), /Не удалось прочитать предложения агента/u);
});
