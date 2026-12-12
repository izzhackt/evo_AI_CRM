// «Переписка»: поиск дела по тексту сообщения (миграция 443). Читатель страницы терпим: лишние ключи строки игнорирует,
// негодные и повторные строки и сбой чтения дают меньше совпадений, а не ошибку списка; запрос короче 3 знаков в базу не уходит.
// Что видит каждая роль и как работает сама база, доказывает supabase/tests/platform_case_chat_message_search.sql.
import assert from "node:assert/strict";
import test from "node:test";

import {
  caseChatMessageSearchTerm, decodeCaseChatMessageHits, textOnlyCaseHits, withMessageHits,
} from "../src/lib/v3/case-chat-search.ts";
import { readCaseChatMessageHits } from "../src/lib/v3/case-chat-message-search-source.ts";

const id = (n) => `44300000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = Object.freeze({ organizationId: id(1), membershipId: id(2) });
const row = (n, overrides = {}) => ({
  student_case_id: id(500 + n), student_display_name: `Студентка ${n}`, message_id: id(800 + n),
  message_at: "2026-12-10T09:00:00+00:00", snippet: "…нужно общежитие в сентябре", ...overrides,
});
function recordingClient(data, error = null) {
  const calls = [];
  return {
    calls,
    client: { schema(schema) { return { rpc(name, args) { calls.push({ schema, name, args }); return Promise.resolve({ data, error }); } }; } },
  };
}

test("the reader asks the 443 function with the trimmed query and the queue as a state, and maps rows", async () => {
  const { client, calls } = recordingClient([row(1), row(2, { message_at: "2026-12-09T09:00:00+00:00" })]);
  const hits = await readCaseChatMessageHits(actor, "  общежитие ", "needs_reply", { client });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].schema, "platform");
  assert.equal(calls[0].name, "staff_case_chat_message_search_v1");
  assert.equal(calls[0].args.p_query, "общежитие");
  assert.equal(calls[0].args.p_await_state, "needs_reply");
  assert.ok(calls[0].args.p_limit >= 20 && calls[0].args.p_limit <= 50, "within the database limit");
  assert.deepEqual(hits.map((hit) => [hit.studentCaseId, hit.studentDisplayName]), [[id(501), "Студентка 1"], [id(502), "Студентка 2"]]);
  assert.equal(hits[0].snippet, "…нужно общежитие в сентябре");
  assert.equal(Object.keys(hits[0]).sort().join(), "messageAt,messageId,snippet,studentCaseId,studentDisplayName");
});

test("the «all» queue sends no await state", async () => {
  const { client, calls } = recordingClient([]);
  await readCaseChatMessageHits(actor, "виза", "all", { client });
  assert.equal(calls[0].args.p_await_state, null);
});

test("a query shorter than 3 or longer than 100 characters, or an unknown queue, never reaches the database", async () => {
  const { client, calls } = recordingClient([row(1)]);
  for (const query of [null, "", "  ", "ab", "  я  ", "я".repeat(101)]) {
    assert.deepEqual(await readCaseChatMessageHits(actor, query, "all", { client }), []);
  }
  assert.deepEqual(await readCaseChatMessageHits(actor, "общежитие", "nonsense", { client }), []);
  assert.equal(calls.length, 0);
  assert.equal((await readCaseChatMessageHits(actor, "я".repeat(100), "all", { client })).length, 1);
  assert.equal(caseChatMessageSearchTerm("  виза "), "виза");
  assert.equal(caseChatMessageSearchTerm("ab"), null);
});

test("tolerant reading: unknown keys are ignored, bad or repeated rows are dropped, never an error", () => {
  const hits = decodeCaseChatMessageHits([
    row(1, { future_column: { nested: true }, rank: 0.4 }),
    row(1, { message_id: id(899) }),
    row(2, { student_case_id: "not-a-uuid" }),
    row(3, { message_at: "yesterday" }),
    row(4, { snippet: "" }),
    row(5, { snippet: 7 }),
    row(6, { student_display_name: "" }),
    null,
    "text",
    row(7),
  ]);
  assert.deepEqual(hits.map((hit) => hit.studentCaseId), [id(501), id(507)]);
});

test("a failing or unavailable function (for example before 443 is applied) gives no hits, not an error", async () => {
  assert.deepEqual(await readCaseChatMessageHits(actor, "общежитие", "all", { client: recordingClient(null, { code: "PGRST202" }).client }), []);
  assert.deepEqual(await readCaseChatMessageHits(actor, "общежитие", "all", { client: recordingClient({ not: "an array" }).client }), []);
  const throwing = { schema() { throw new Error("network"); } };
  assert.deepEqual(await readCaseChatMessageHits(actor, "общежитие", "all", { client: throwing }), []);
});

test("the answer never exceeds the cap", () => {
  const rows = Array.from({ length: 8 }, (_, n) => row(n + 1));
  assert.equal(decodeCaseChatMessageHits(rows, 3).length, 3);
});

test("cases the list already shows by name are not repeated in the text block; order and the cap are kept", () => {
  const hits = [1, 2, 3, 4].map((n) => decodeCaseChatMessageHits([row(n)])[0]);
  assert.deepEqual(textOnlyCaseHits(hits, [id(502)]).map((hit) => hit.studentCaseId), [id(501), id(503), id(504)]);
  assert.deepEqual(textOnlyCaseHits(hits, [], 2).map((hit) => hit.studentCaseId), [id(501), id(502)]);
  const read = { list: { rows: [{ studentCaseId: id(501) }], truncated: false }, readAt: "x" };
  assert.deepEqual(withMessageHits(read, hits).messageHits.map((hit) => hit.studentCaseId), [id(502), id(503), id(504)]);
  assert.equal("messageHits" in withMessageHits(read, [hits[0]]), false, "nothing new to show: the key is absent");
  assert.equal(withMessageHits(read, []), read);
});
