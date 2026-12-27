import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";

/*
 * Колонка «Успешно завершённые» воронки поступления (владелец, 26.12.2026: «и воронку малайзию добавить - успешно
 * завершенные. в конце после прибыл»; 27.12.2026: «во всех странах добавь»). Поведение: колонка есть на каждой доске;
 * подпись не повторяет шаг; адрес возврата её помнит;
 * дела читаются своей функцией базы с теми же фильтрами, что доска; «Завершить дело» с доски открывается только для
 * дела в работе, которое этому человеку разрешает завершить база. Supabase, сессия и next/cache подменены; SQL
 * проверяет supabase/tests/platform_admissions_completed_cases.sql.
 */
const root = new URL("../src/lib/", import.meta.url);
const moduleUrl = (source) => `data:text/javascript,${encodeURIComponent(source)}`;
const harness = { actor: null, calls: [], response: null, closure: null, closureError: false, closureReads: 0 };
globalThis.__completedColumnHarness = harness;
const supabaseStub = "export async function createSupabaseServerClient(){return {schema(schema){return {async rpc(name,args,options){const h=globalThis.__completedColumnHarness;h.calls.push({schema,name,args,options});return h.response;}}}};}";
const closureStub = [
  "export class PlatformClosureError extends Error {}",
  "export async function readCaseClosure(){const h=globalThis.__completedColumnHarness;h.closureReads+=1;if(h.closureError)throw new Error('private provider error');return h.closure;}",
  "export function closureNoteInput(){return null;} export function parseCaseCloseOutcome(){return null;}",
  "export function parseClosureUuid(){return null;} export function parseClosureVersion(){return null;}",
  "export function parseLeadCloseReason(){return null;}",
  "export async function setCaseClosed(){throw new Error('unused');} export async function setLeadClosed(){throw new Error('unused');}",
].join("\n");
registerHooks({ resolve(specifier, context, next) {
  const parent = context.parentURL ?? "";
  if (parent.endsWith("/platform-admissions-pipeline.ts") && specifier === "./supabase/server") return { shortCircuit: true, url: moduleUrl(supabaseStub) };
  if (parent.endsWith("/platform-closure-actions.ts")) {
    if (specifier === "next/cache") return { shortCircuit: true, url: moduleUrl("export function revalidatePath(){}") };
    if (specifier === "./platform-guards") return { shortCircuit: true, url: moduleUrl("export async function requirePlatformStaffActor(){return globalThis.__completedColumnHarness.actor;}") };
    if (specifier === "./platform-closure") return { shortCircuit: true, url: moduleUrl(closureStub) };
    if (specifier === "./server/action-form-fields") return { shortCircuit: true, url: new URL("server/action-form-fields.ts", root).href };
    if (specifier === "./v3/wording") return { shortCircuit: true, url: new URL("v3/wording.ts", root).href };
  }
  return next(specifier, context);
} });

const { ADMISSIONS_PIPELINE_DIRECTIONS, completedColumnLabel, parseAdmissionsPipelineFile } = await import("../src/lib/admissions-pipeline-steps.ts");
const { parseAdmissionsBoardReturnTo } = await import("../src/lib/v3/admissions-board-return.ts");
const { readAdmissionsCompletedCases } = await import("../src/lib/platform-admissions-pipeline.ts");
const { caseCompletionCheckAction } = await import("../src/lib/platform-closure-actions.ts");

const organizationId = "59948000-0000-4000-8000-000000000001";
const caseId = "59948000-0000-4000-8000-000000000901";
const actor = (systemRole, permissionKeys, presentationRole = null) =>
  ({ organizationId, systemRole, permissionKeys, presentationRole, assignments: [] });
const json = (key) => JSON.parse(readFileSync(new URL(`../src/content/pipelines/admissions/${key}.json`, import.meta.url), "utf8"));

test("every board has the completed column under one name: each country, «Европа» and «Все страны»", () => {
  assert.ok(ADMISSIONS_PIPELINE_DIRECTIONS.length > 1);
  const label = completedColumnLabel("MY");
  assert.ok(label);
  // null — общий файл: «Все страны» и раздел «Европа». Новая страна без колонки не пройдёт здесь.
  for (const direction of [...ADMISSIONS_PIPELINE_DIRECTIONS, null]) {
    assert.equal(completedColumnLabel(direction), label, String(direction));
  }
});

test("a bad completed column breaks the file: repeating a step name, or untrimmed", () => {
  const my = json("my");
  assert.doesNotThrow(() => parseAdmissionsPipelineFile(my, "my"));
  assert.throws(() => parseAdmissionsPipelineFile({ ...my, completedColumn: my.steps[0].label }, "my"), /completedColumn/u);
  assert.throws(() => parseAdmissionsPipelineFile({ ...my, completedColumn: ` ${my.completedColumn}` }, "my"), /completedColumn/u);
});

test("«back to the board» keeps the completed column chosen on a phone, and refuses unknown stages", () => {
  const href = "/admissions-pipeline?country=MY&stage=completed";
  assert.equal(parseAdmissionsBoardReturnTo(href), href);
  assert.equal(parseAdmissionsBoardReturnTo("/admissions-pipeline?country=MY&stage=finished"), null);
});

test("completed cases are read by their own database function with the board's filters", async () => {
  harness.calls = [];
  harness.response = { error: null, data: { truncated: false, rows: [{
    student_case_id: caseId, student_display_name: "Студент Синтетический", target_country: "MY",
    primary_institution_name: "Синтетический вуз", current_curator_membership_id: null, current_curator_display_name: null,
    pipeline_stage: "arrived", awaiting_ack: false, overdue: false, needs_reply: false,
  }] } };
  const staff = actor("staff", ["case.read.full"]);
  const board = await readAdmissionsCompletedCases(staff, { country: "MY", query: "  синт  " });
  assert.deepEqual(harness.calls, [{ schema: "platform", name: "staff_admissions_completed_cases_v1",
    args: { p_curator_membership_id: undefined, p_direction: undefined, p_country: "MY", p_query: "синт" }, options: { get: true } }]);
  assert.deepEqual(board.rows.map((row) => [row.studentCaseId, row.pipelineStage]), [[caseId, "arrived"]]);
  assert.equal(board.truncated, false);
  harness.response = { data: null, error: { code: "42501", message: "forbidden" } };
  await assert.rejects(readAdmissionsCompletedCases(staff, { country: "MY" }));
});

test("«Завершить дело» from the board opens only for an active case this person may close", async () => {
  harness.actor = actor("staff", ["case.lifecycle.change"]);
  harness.closureError = false;
  harness.closure = { state: "active", canChange: true, admissionsVersion: "4" };
  assert.deepEqual(await caseCompletionCheckAction(caseId), { status: "ready", version: "4" });
  for (const closure of [
    { state: "closed", canChange: true, admissionsVersion: "5" },
    { state: "active", canChange: false, admissionsVersion: "4" },
  ]) {
    harness.closure = closure;
    const check = await caseCompletionCheckAction(caseId);
    assert.equal(check.status, "refused");
    assert.ok(check.message);
  }
  harness.closureError = true;
  assert.equal((await caseCompletionCheckAction(caseId)).status, "refused");
  harness.closureError = false;
  // Без права и в «просмотре роли» отказ — ещё до чтения дела.
  for (const someone of [actor("staff", ["case.read.full"]), actor("admin", [], "sales")]) {
    harness.actor = someone;
    harness.closureReads = 0;
    assert.equal((await caseCompletionCheckAction(caseId)).status, "refused");
    assert.equal(harness.closureReads, 0);
  }
});
