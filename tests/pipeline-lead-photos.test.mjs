// Фото лидов на карточках воронки (владелец 29.12.2026): что спрашивается у базы, что получает доска и когда фото нет.
//
//   node --conditions=react-server --experimental-strip-types --test tests/pipeline-lead-photos.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { readFunnelPhotos } from "../src/lib/v3/lead-photos-source.ts";

const ORG = "a0000000-0000-4000-8000-000000000001";
const id = (n) => `b0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const chat = (n) => `c0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const VERSION = "0123456789abcdef";
const url = (conversation, version = VERSION) => `/api/v3/inbox/conversations/${conversation}/avatar?v=${version}`;

const actor = (patch = {}) => ({ systemRole: null, presentationRole: null, organizationId: ORG,
  permissionKeys: ["lead.read", "lead.sales.workflow.manage", "communication.read.full"], ...patch });

/** База на словах: у каждого лида из `withChat` есть чат с фото; у чатов из `chats` есть фото. Записывает, что спросили. */
function database({ withChat = () => true, chats = () => true, fail = () => false, rows } = {}) {
  const calls = [];
  const client = { schema: (schema) => ({ rpc: async (name, params, options) => {
    calls.push({ schema, name, params, options });
    if (fail(name)) return { data: null, error: { code: "57014" } };
    if (name === "staff_lead_avatars_v1") {
      return { error: null, data: rows ?? params.p_lead_ids.filter(withChat).map((lead) => ({ lead_id: lead, conversation_id: chat(Number(lead.slice(-12))), version: VERSION })) };
    }
    return { error: null, data: params.p_conversation_ids.filter(chats).map((conversation) => ({ conversation_id: conversation, version: VERSION })) };
  } }) };
  return { calls, client };
}

test("leads are asked 500 at a time under the member's organization; the url is the chat's own photo route", async () => {
  const leads = Array.from({ length: 1201 }, (_, index) => id(index + 1));
  const { calls, client } = database({ withChat: (lead) => lead !== id(2) });
  const photos = await readFunnelPhotos(actor(), leads, [], { client });
  assert.deepEqual(calls.map((call) => [call.schema, call.name, call.params.p_organization_id, call.params.p_lead_ids.length]), [
    ["platform", "staff_lead_avatars_v1", ORG, 500], ["platform", "staff_lead_avatars_v1", ORG, 500], ["platform", "staff_lead_avatars_v1", ORG, 201]]);
  assert.equal(calls.some((call) => call.options?.get === true), false, "сотни id не идут адресом запроса");
  assert.equal(photos.byLead.size, 1200);
  assert.equal(photos.byLead.get(id(1)), url(chat(1)));
  assert.equal(photos.byLead.has(id(2)), false, "лид без чата с фото — без фото");
});

test("unsorted chats are asked 100 at a time, through the chat list's own reader", async () => {
  const chats = Array.from({ length: 205 }, (_, index) => chat(index + 1));
  const { calls, client } = database({ chats: (conversation) => conversation !== chat(3) });
  const photos = await readFunnelPhotos(actor(), [], chats, { client });
  assert.deepEqual(calls.map((call) => [call.name, call.params.p_conversation_ids.length]),
    [["staff_conversation_avatars_v1", 100], ["staff_conversation_avatars_v1", 100], ["staff_conversation_avatars_v1", 5]]);
  assert.equal(photos.byConversation.get(chat(1)), url(chat(1)));
  assert.equal(photos.byConversation.has(chat(3)), false);
  assert.equal(photos.byLead.size, 0);
});

test("a viewer who may not open chats gets no photos at all, and nothing is asked", async () => {
  const { calls, client } = database();
  assert.equal(await readFunnelPhotos(actor({ permissionKeys: ["lead.read", "lead.sales.workflow.manage"] }), [id(1)], [chat(1)], { client }), null);
  assert.deepEqual(calls, []);
  assert.notEqual(await readFunnelPhotos(actor({ systemRole: "admin", permissionKeys: [] }), [id(1)], [], { client }), null, "администратору фото положены");
});

test("a failed read — or a row for a lead nobody asked about — gives no photos, not wrong ones", async () => {
  for (const name of ["staff_lead_avatars_v1", "staff_conversation_avatars_v1"]) {
    const { client } = database({ fail: (asked) => asked === name });
    assert.equal(await readFunnelPhotos(actor(), [id(1)], [chat(1)], { client }), null, name);
  }
  const { client } = database({ rows: [{ lead_id: id(9), conversation_id: chat(9), version: VERSION }] });
  assert.equal(await readFunnelPhotos(actor(), [id(1)], [], { client }), null);
});

test("a row with a broken chat id or version is left without a photo; the others keep theirs", async () => {
  const { client } = database({ rows: [
    { lead_id: id(1), conversation_id: chat(1), version: "NOT-HEX" },
    { lead_id: id(2), conversation_id: "nope", version: VERSION },
    { lead_id: id(3), conversation_id: chat(3), version: VERSION },
  ] });
  const photos = await readFunnelPhotos(actor(), [id(1), id(2), id(3)], [], { client });
  assert.deepEqual([...photos.byLead], [[id(3), url(chat(3))]]);
});
