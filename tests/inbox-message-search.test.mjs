// «WhatsApp»: поиск чата по тексту сообщения (миграция 431). Читатель страницы терпим: лишние ключи строки игнорирует,
// негодные строки и сбой чтения дают меньше совпадений, а не ошибку списка; запрос короче 3 знаков в базу не уходит.
// Чистые части: отбор «найдено только по тексту» и разбор вырезки на совпадение. Что видит каждая роль и как работает
// сама база, доказывает supabase/tests/platform_inbox_message_search.sql (настоящая цепочка Postgres).
import assert from "node:assert/strict";
import test from "node:test";

import { searchPlatformConversationMessages } from "../src/lib/platform-communications.ts";
import { splitSnippetByQuery, textOnlyHits } from "../src/lib/v3/inbox-search.ts";

const ORGANIZATION_ID = "43000000-0000-4000-8000-000000000001";
const actor = Object.freeze({
  authUserId: "43000000-0000-4000-8000-000000000002",
  profileId: "43000000-0000-4000-8000-000000000003",
  membershipId: "43000000-0000-4000-8000-000000000004",
  organizationId: ORGANIZATION_ID,
  displayName: "Sales User",
  email: "sales@example.test",
  systemRole: "staff", assignments: [], permissionKeys: ["communication.read.full"],
  presentationRole: null,
  platformAccessVersion: 1,
});
const id = (n) => `43000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function recordingClient(data, error = null) {
  const calls = [];
  return {
    calls,
    client: {
      schema(schema) {
        return {
          rpc(functionName, args, options) {
            calls.push({ schema, functionName, args, options });
            return Promise.resolve({ data, error });
          },
        };
      },
    },
  };
}
const row = (n, overrides = {}) => ({
  conversation_id: id(100 + n), message_id: id(200 + n), message_at: "2026-12-10T09:00:00+00:00",
  subject: "WhatsApp ••••4664", queue: "sales", snippet: "…нужно общежитие в сентябре", ...overrides,
});

test("the reader asks the 431 function with the trimmed query and the queue wire name, and maps rows", async () => {
  const { client, calls } = recordingClient([row(1), row(2, { message_at: "2026-12-09T09:00:00+00:00" })]);
  const hits = await searchPlatformConversationMessages(actor, { query: "  общежитие ", queue: "admissions", limit: 10 }, { client });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].schema, "platform");
  assert.equal(calls[0].functionName, "staff_communication_message_search");
  assert.deepEqual(calls[0].args, { p_organization_id: ORGANIZATION_ID, p_query: "общежитие", p_limit: 10, p_queue: "curator" });
  assert.deepEqual(hits.map((hit) => [hit.conversationId, hit.messageId]), [[id(101), id(201)], [id(102), id(202)]]);
  assert.equal(hits[0].snippet, "…нужно общежитие в сентябре");
});

test("without a queue the argument is not sent at all", async () => {
  const { client, calls } = recordingClient([]);
  await searchPlatformConversationMessages(actor, { query: "виза" }, { client });
  assert.equal("p_queue" in calls[0].args, false);
  assert.equal(calls[0].args.p_limit, 20);
});

test("a query shorter than 3 or longer than 100 characters never reaches the database", async () => {
  const { client, calls } = recordingClient([row(1)]);
  for (const query of ["", "  ", "ab", "  я  ", "я".repeat(101)]) {
    assert.deepEqual(await searchPlatformConversationMessages(actor, { query }, { client }), []);
  }
  assert.equal(calls.length, 0);
  assert.equal((await searchPlatformConversationMessages(actor, { query: "я".repeat(100) }, { client })).length, 1);
});

test("tolerant reading: unknown keys are ignored, bad or repeated rows are dropped, never an error", async () => {
  const { client } = recordingClient([
    row(1, { future_column: { nested: true }, rank: 0.4 }),
    row(1, { message_id: id(299) }),
    row(2, { conversation_id: "not-a-uuid" }),
    row(3, { message_at: "yesterday" }),
    row(4, { snippet: "" }),
    row(5, { snippet: 7 }),
    null,
    "text",
    row(6, { subject: null }),
  ]);
  const hits = await searchPlatformConversationMessages(actor, { query: "общежитие" }, { client });
  assert.deepEqual(hits.map((hit) => hit.conversationId), [id(101), id(106)]);
  assert.equal(hits[1].subject, "");
});

test("a failing or unavailable function (for example before 431 is applied) gives no hits, not an error", async () => {
  assert.deepEqual(await searchPlatformConversationMessages(actor, { query: "общежитие" }, { client: recordingClient(null, { code: "PGRST202" }).client }), []);
  assert.deepEqual(await searchPlatformConversationMessages(actor, { query: "общежитие" }, { client: recordingClient({ not: "an array" }).client }), []);
});

test("the answer never exceeds the requested limit", async () => {
  const rows = Array.from({ length: 8 }, (_, n) => row(n + 1));
  const hits = await searchPlatformConversationMessages(actor, { query: "общежитие", limit: 3 }, { client: recordingClient(rows).client });
  assert.equal(hits.length, 3);
});

test("chats the list already shows are not repeated in the text block; order and the cap are kept", () => {
  const hits = [1, 2, 3, 4].map((n) => ({ conversationId: id(n) }));
  assert.deepEqual(textOnlyHits(hits, [id(2)]).map((hit) => hit.conversationId), [id(1), id(3), id(4)]);
  assert.deepEqual(textOnlyHits(hits, [], 2).map((hit) => hit.conversationId), [id(1), id(2)]);
  assert.deepEqual(textOnlyHits([], [id(1)]), []);
});

test("the snippet is split around every match, ignoring case; a query that cannot be located leaves the text whole", () => {
  assert.deepEqual(splitSnippetByQuery("Нужно ОБЩЕЖИТИЕ, общежитие рядом", " общежитие "), [
    { text: "Нужно ", match: false }, { text: "ОБЩЕЖИТИЕ", match: true }, { text: ", ", match: false },
    { text: "общежитие", match: true }, { text: " рядом", match: false },
  ]);
  assert.deepEqual(splitSnippetByQuery("Нет совпадения", "виза"), [{ text: "Нет совпадения", match: false }]);
  assert.deepEqual(splitSnippetByQuery("Любой текст", "  "), [{ text: "Любой текст", match: false }]);
  // The joined parts always give the original text back (nothing lost, nothing added).
  const original = "…передайте, что Тимур тоже хочет, Тимур!";
  assert.equal(splitSnippetByQuery(original, "тимур").map((part) => part.text).join(""), original);
});
