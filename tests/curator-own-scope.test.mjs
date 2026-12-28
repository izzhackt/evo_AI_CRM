// Куратор работает только с поступлением (решение владельца 28.12.2026): что серверные чтения отдают его экранам. Supabase
// подменён; сами права в базе проверяет supabase/tests/platform_curator_own_scope.sql, меню и маршруты — v3-navigation и v3-shell.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

const harness = { calls: [], answer: null };
globalThis.__curatorScopeHarness = harness;
const SUPABASE_STUB = `data:text/javascript,${encodeURIComponent(
  "export async function createSupabaseServerClient(){return {schema(schema){return {async rpc(name,args){const h=globalThis.__curatorScopeHarness;h.calls.push({schema,name,args});return h.answer();}}}};}",
)}`;
registerHooks({ resolve(specifier, context, next) {
  if (/\/supabase\/server(?:\.ts)?$/u.test(specifier)) return { shortCircuit: true, url: SUPABASE_STUB };
  if (specifier.startsWith(".") && !/\.[a-z]+$/u.test(specifier)) {
    const url = new URL(`${specifier}.ts`, context.parentURL);
    if (existsSync(fileURLToPath(url))) return { shortCircuit: true, url: url.href };
  }
  return next(specifier, context);
} });
const { readConversationCaseId } = await import("../src/lib/v3/conversation-case-source.ts");
const { readStaffTaskLeadContext } = await import("../src/lib/server/platform-staff-task-repository.ts");

const ID = (n) => `49200000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const staff = (...permissionKeys) => ({ organizationId: ID(1), membershipId: ID(2), systemRole: "staff", presentationRole: null, assignments: [], permissionKeys });
const curator = staff("communication.read.full", "lead.read", "case.read.full");
const sales = staff("communication.read.full", "lead.read", "lead.sales.workflow.manage");

test("«Открыть дело»: the database names the case of the chat; without an answer the chat stays, without the link", async () => {
  harness.calls = [];
  harness.answer = () => ({ data: ID(80), error: null });
  assert.equal(await readConversationCaseId(curator, ID(10)), ID(80));
  assert.deepEqual(harness.calls, [{ schema: "platform", name: "staff_conversation_case_v1", args: { p_organization_id: ID(1), p_conversation_id: ID(10) } }]);
  for (const [label, answer] of [
    ["no case", () => ({ data: null, error: null })],
    ["refused", () => ({ data: null, error: { code: "42501", message: "conversation_forbidden" } })],
    ["not an id", () => ({ data: "дело", error: null })],
    ["the database is down", () => { throw new Error("private provider error"); }],
  ]) {
    harness.answer = answer;
    assert.equal(await readConversationCaseId(curator, ID(10)), null, label);
  }
});

test("a task about a lead offers the funnel only to those who may open it", async () => {
  // База отвечает «лид читается»: у куратора это лид его студента, воронка от этого не открывается.
  const readable = (opens) => () => ({ data: { lead_id: ID(70), client_name: "Выдуманный Клиент", client_phone: null, workflow_version: "3",
    next_action: null, next_action_due_date: null, can_open_pipeline: opens }, error: null });
  harness.answer = readable(true);
  assert.equal((await readStaffTaskLeadContext(sales, ID(70))).canOpenPipeline, true);
  assert.equal((await readStaffTaskLeadContext(curator, ID(70))).canOpenPipeline, false);
  harness.answer = readable(false);
  assert.equal((await readStaffTaskLeadContext(sales, ID(70))).canOpenPipeline, false);
});
