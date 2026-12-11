// «Командный чат»: поиск по тексту сообщений (миграция 434). Читатель терпим: лишние ключи строки игнорирует, негодную строку
// отбрасывает, а не роняет поиск; запрос вне 3..100 знаков в базу не уходит; канал, который актору читать нельзя, в ответе не
// остаётся, даже если база его вернула. Что видит каждая роль и как работает сама база, доказывает
// supabase/tests/platform_team_chat_message_search.sql (настоящая цепочка Postgres).
import assert from "node:assert/strict";
import test from "node:test";

import { decodeTeamChatSearchHits, teamChatSearchQuery } from "../src/lib/platform-team-chat-search.ts";
import { searchTeamChatMessages } from "../src/lib/server/platform-team-chat-search-repository.ts";

const ORGANIZATION_ID = "43400000-0000-4000-8000-000000000001";
const id = (n) => `43400000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = (permissionKeys) => Object.freeze({
  authUserId: id(2), profileId: id(3), membershipId: id(4), organizationId: ORGANIZATION_ID,
  displayName: "Sales User", email: "sales@example.test", systemRole: "staff", assignments: [], permissionKeys,
  presentationRole: null, platformAccessVersion: 1,
});
const row = (n, overrides = {}) => ({
  message_id: id(100 + n), channel_key: "general", created_at: "2026-12-10T09:00:00+00:00",
  author_short_name: "Айгерим М.", author_name: "Айгерим Макетова", snippet: "…нужно общежитие в сентябре", ...overrides,
});
function recordingClient(data, error = null) {
  const calls = [];
  return { calls, client: { schema: (schema) => ({ rpc: (functionName, args) => { calls.push({ schema, functionName, args }); return Promise.resolve({ data, error }); } }) } };
}

test("the query is trimmed and must be 3..100 characters, counted as characters", () => {
  assert.equal(teamChatSearchQuery("  общежитие "), "общежитие");
  assert.equal(teamChatSearchQuery("виз"), "виз");
  assert.equal(teamChatSearchQuery("ab"), null);
  assert.equal(teamChatSearchQuery("  ab  "), null);
  assert.equal(teamChatSearchQuery(""), null);
  assert.equal(teamChatSearchQuery(undefined), null);
  assert.equal(teamChatSearchQuery("я".repeat(100)), "я".repeat(100));
  assert.equal(teamChatSearchQuery("я".repeat(101)), null);
  assert.equal(teamChatSearchQuery("😀".repeat(100)), "😀".repeat(100));
});

test("the decoder ignores extra keys, drops bad rows and keeps the order", () => {
  const hits = decodeTeamChatSearchHits([
    row(1, { unknown_future_key: { a: 1 } }), null, "text", [], row(2, { message_id: "not-a-uuid" }), row(3, { channel_key: "secret" }),
    row(4, { created_at: "yesterday" }), row(5, { snippet: "" }), row(6, { author_short_name: 7 }),
    row(7, { channel_key: "sales", author_name: undefined, snippet: "я".repeat(400) }),
  ]);
  assert.deepEqual(hits.map((hit) => hit.messageId), [id(101), id(107)]);
  assert.equal(hits[0].authorShortName, "Айгерим М.");
  assert.equal(hits[0].authorName, "Айгерим Макетова");
  assert.equal(hits[1].channel, "sales");
  assert.equal(hits[1].authorName, "Айгерим М.", "no full name: the short one stands in for the tooltip");
  assert.equal(hits[1].snippet.length, 200, "a snippet is capped");
  for (const wire of [null, undefined, {}, "x", 5]) assert.deepEqual(decodeTeamChatSearchHits(wire), []);
});

test("the reader asks the 434 function with the trimmed query and a clamped limit, and maps rows", async () => {
  const { client, calls } = recordingClient([row(1), row(2, { channel_key: "sales" })]);
  const hits = await searchTeamChatMessages(actor(["team.chat.general", "team.chat.sales"]), { query: "  общежитие ", limit: 500 }, { client });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].schema, "platform");
  assert.equal(calls[0].functionName, "team_chat_message_search");
  assert.deepEqual(calls[0].args, { p_organization_id: ORGANIZATION_ID, p_query: "общежитие", p_limit: 50 });
  assert.deepEqual(hits.map((hit) => [hit.messageId, hit.channel]), [[id(101), "general"], [id(102), "sales"]]);
  const { calls: defaults, client: other } = recordingClient([]);
  await searchTeamChatMessages(actor(["team.chat.general"]), { query: "виза" }, { client: other });
  assert.equal(defaults[0].args.p_limit, 20);
});

test("a channel the actor may not read is dropped even if the database returned it", async () => {
  const { client } = recordingClient([row(1), row(2, { channel_key: "admissions" }), row(3, { channel_key: "sales" })]);
  const hits = await searchTeamChatMessages(actor(["team.chat.general", "team.chat.sales"]), { query: "общежитие" }, { client });
  assert.deepEqual(hits.map((hit) => hit.channel), ["general", "sales"]);
});

test("a short query never reaches the database; database refusals become named failures", async () => {
  const { client, calls } = recordingClient([]);
  await assert.rejects(searchTeamChatMessages(actor(["team.chat.general"]), { query: "ab" }, { client }), { status: "invalid" });
  assert.equal(calls.length, 0);
  for (const [code, status] of [["42501", "forbidden"], ["22023", "invalid"], ["XX000", "unavailable"]]) {
    const failing = recordingClient(null, { code });
    await assert.rejects(searchTeamChatMessages(actor(["team.chat.general"]), { query: "общежитие" }, { client: failing.client }), { status });
  }
});
