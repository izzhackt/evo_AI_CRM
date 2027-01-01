// «Карточка лида» и «Заметка» у чата, лид которого сотруднику не открыт (№17, №22). Supabase подменён; само правило в базе
// проверяет supabase/tests/platform_qa_boards.sql.
//
//   node --conditions=react-server --experimental-strip-types --test tests/v3-inbox-lead-card.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

const harness = { calls: [], answer: null };
globalThis.__leadCardHarness = harness;
const SUPABASE_STUB = `data:text/javascript,${encodeURIComponent(
  "export async function createSupabaseServerClient(){return {schema(schema){return {async rpc(name,args){const h=globalThis.__leadCardHarness;h.calls.push({schema,name,args});return h.answer();}}}};}",
)}`;
registerHooks({ resolve(specifier, context, next) {
  if (/\/supabase\/server(?:\.ts)?$/u.test(specifier)) return { shortCircuit: true, url: SUPABASE_STUB };
  if (specifier.startsWith("@/")) return { shortCircuit: true, url: new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href };
  if (specifier.startsWith(".") && !/\.[a-z]+$/u.test(specifier)) {
    const url = new URL(`${specifier}.ts`, context.parentURL);
    if (existsSync(fileURLToPath(url))) return { shortCircuit: true, url: url.href };
  }
  return next(specifier, context);
} });
const { inboxChatForLeadCard } = await import("../src/lib/v3/inbox-lead-card.ts");
const { readInboxLeadCard } = await import("../src/lib/v3/inbox-lead-card-source.ts");
const { v3InboxProfileHref } = await import("../src/lib/v3/inbox-profile-link.ts");

const ID = (n) => `51400000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { organizationId: ID(1), membershipId: ID(2), systemRole: "staff", presentationRole: null, assignments: [], permissionKeys: ["lead.read", "lead.sales.workflow.manage"] };
const view = { selected: { id: ID(10), chat: { noteComposer: { leadId: ID(70), requestId: ID(71) } } }, conversations: [] };
const chat = { view, dial: { status: "ready", mapped: true }, leadId: ID(70), worksSales: true };

test("the chat asks the database about its lead; a failed or foreign answer leaves the chat as it was", async () => {
  harness.calls = [];
  harness.answer = () => ({ data: { lead_id: ID(70), card: "other_owner" }, error: null });
  assert.equal(await readInboxLeadCard(actor, ID(10), ID(70)), "other_owner");
  assert.deepEqual(harness.calls, [{ schema: "platform", name: "staff_conversation_lead_card_v1", args: { p_organization_id: ID(1), p_conversation_id: ID(10) } }]);
  for (const [label, answer] of [
    ["refused", () => ({ data: null, error: { code: "42501" } })],
    ["another lead", () => ({ data: { lead_id: ID(99), card: "other_owner" }, error: null })],
    ["a new word", () => ({ data: { lead_id: ID(70), card: "later" }, error: null })],
    ["the database is down", () => { throw new Error("private provider error"); }],
  ]) {
    harness.answer = answer;
    assert.equal(await readInboxLeadCard(actor, ID(10), ID(70)), null, label);
  }
});

test("a lead of another manager: no card link, no note, no call, and the reason in words", () => {
  const lead = inboxChatForLeadCard("other_owner", chat);
  assert.equal(v3InboxProfileHref(actor, { leadId: lead.leadId, studentCaseId: null }), null);
  assert.equal(lead.view.selected.chat.noteComposer, null);
  assert.equal(lead.dial.status, "off");
  assert.equal(lead.note, "Лид у другого менеджера");
  assert.equal(inboxChatForLeadCard("unowned", chat).note, "Возьмите лида в воронке");
  assert.equal(inboxChatForLeadCard("unavailable", chat).note, null, "причину не выдумываем");
  assert.equal(inboxChatForLeadCard("other_owner", { ...chat, worksSales: false }).note, null, "куратору это ни о чём");
});

test("a lead that became a student has no card page: the link goes, the note and the call stay", () => {
  const lead = inboxChatForLeadCard("no_page", chat);
  assert.equal(v3InboxProfileHref(actor, { leadId: lead.leadId, studentCaseId: null }), null);
  assert.equal(lead.view, view);
  assert.deepEqual([lead.dial, lead.note], [chat.dial, null]);
});

test("an open card and an unread answer change nothing", () => {
  for (const card of ["open", null]) {
    const lead = inboxChatForLeadCard(card, chat);
    assert.equal(lead.view, view);
    assert.equal(v3InboxProfileHref(actor, { leadId: lead.leadId, studentCaseId: null }), `/profile?id=${ID(70)}`);
    assert.deepEqual([lead.dial, lead.note], [chat.dial, null]);
  }
});
