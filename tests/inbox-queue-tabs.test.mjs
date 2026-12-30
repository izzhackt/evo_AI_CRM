import assert from "node:assert/strict";
import test from "node:test";

import { listPlatformConversations } from "../src/lib/platform-communications.ts";
import { buildV3InboxHref, inboxTabListOptions, legacyWaitingHref } from "../src/lib/v3/inbox-href.ts";
import {
  formatWaitShort,
  waitSpoken,
  waitTone,
  waitingMinutes,
} from "../src/lib/v3/inbox-wait.ts";

// «WhatsApp»: вкладки очереди «Мои · Все» и срок ожидания ответа (решение владельца 11.12.2026; вкладку «Ждут ответа»
// убрали 27.12.2026). Данные выдуманы.

const MIN = 60_000;
const SINCE = "2026-12-11T09:00:00.000Z";
const at = (minutes) => Date.parse(SINCE) + minutes * MIN;

test("срок ожидания: цвет по порогам 14 / 15 / 29 / 30 минут", () => {
  assert.equal(waitTone(waitingMinutes(SINCE, at(0))), "neutral");
  assert.equal(waitTone(waitingMinutes(SINCE, at(14) + 59_000)), "neutral", "14 мин 59 с - ещё 14 минут");
  assert.equal(waitTone(waitingMinutes(SINCE, at(15))), "warn");
  assert.equal(waitTone(waitingMinutes(SINCE, at(29) + 59_000)), "warn");
  assert.equal(waitTone(waitingMinutes(SINCE, at(30))), "danger");
  assert.equal(waitTone(waitingMinutes(SINCE, at(60 * 50))), "danger", "красный остаётся на часах и днях");
});

test("срок ожидания: «мин», «ч», «д» и считается круглые сутки", () => {
  assert.equal(formatWaitShort(0), "1 мин", "меньше минуты - не «0 мин»");
  assert.equal(formatWaitShort(14), "14 мин");
  assert.equal(formatWaitShort(59), "59 мин");
  assert.equal(formatWaitShort(60), "1 ч");
  assert.equal(formatWaitShort(60 * 23 + 59), "23 ч");
  assert.equal(formatWaitShort(60 * 24), "1 д");
  assert.equal(formatWaitShort(60 * 24 * 3 + 500), "3 д");
  // Ночь и выходные не вычитаются: сообщение в 02:00, сейчас 14:00 того же дня - 12 часов.
  assert.equal(formatWaitShort(waitingMinutes("2026-12-12T02:00:00.000Z", Date.parse("2026-12-12T14:00:00.000Z"))), "12 ч");
});

test("срок ожидания: слово для читалки вместе с цветом, склонения верны", () => {
  assert.equal(waitSpoken(40), "ждёт ответа 40 минут");
  assert.equal(waitSpoken(21), "ждёт ответа 21 минуту");
  assert.equal(waitSpoken(2), "ждёт ответа 2 минуты");
  assert.equal(waitSpoken(11), "ждёт ответа 11 минут");
  assert.equal(waitSpoken(120), "ждёт ответа 2 часа");
  assert.equal(waitSpoken(60 * 5), "ждёт ответа 5 часов");
  assert.equal(waitSpoken(60 * 24 * 3), "ждёт ответа 3 дня");
  assert.equal(waitSpoken(60 * 24 * 11), "ждёт ответа 11 дней");
});

test("срок ожидания: сбой часов и неразборчивое время не ломают строку", () => {
  assert.equal(waitingMinutes(SINCE, at(-5)), 0, "будущее время - ноль, а не отрицательное число");
  assert.equal(waitingMinutes("не время", at(0)), null);
  assert.equal(waitingMinutes(SINCE, Number.NaN), null);
});

test("вкладки: адрес хранит вкладку и порядок, «Все» - без параметра", () => {
  const filters = { query: null, sort: "newest" };
  assert.equal(buildV3InboxHref({ filters }), "/inbox");
  assert.equal(buildV3InboxHref({ filters: { ...filters, tab: "all" } }), "/inbox", "«Все» открывается как раньше");
  assert.equal(buildV3InboxHref({ filters: { ...filters, tab: "mine" } }), "/inbox?tab=mine");
  assert.equal(buildV3InboxHref({ filters: { ...filters, tab: "mine", sort: "unanswered", query: "Анна" } }), "/inbox?q=%D0%90%D0%BD%D0%BD%D0%B0&tab=mine&sort=unanswered");
  const chat = "ffffffff-6666-4666-8666-000000000001";
  assert.match(buildV3InboxHref({ conversationId: chat, filters: { ...filters, tab: "mine" } }), /tab=mine&conversation=/u, "открытый чат остаётся открытым внутри вкладки");
});

test("вкладки: «Мои» даёт свой параметр чтения, «Все» - прежние", () => {
  assert.deepEqual(inboxTabListOptions("all"), {});
  assert.deepEqual(inboxTabListOptions("mine"), { mineOnly: true });
});

test("прежние «только ждущие» открывают «Неотвеченные», остальные адреса не трогают", () => {
  const chat = "ffffffff-6666-4666-8666-000000000001";
  const open = { waiting: false, tab: undefined, query: null, conversationId: null };
  assert.equal(legacyWaitingHref({ ...open, tab: "waiting" }), "/inbox?sort=unanswered", "вкладка «Ждут ответа»");
  assert.equal(legacyWaitingHref({ ...open, waiting: true }), "/inbox?sort=unanswered", "«Только ждут ответа»");
  assert.equal(
    legacyWaitingHref({ ...open, tab: "waiting", query: "Анна", conversationId: chat }),
    `/inbox?q=%D0%90%D0%BD%D0%BD%D0%B0&sort=unanswered&conversation=${chat}`,
    "поиск и открытый чат остаются",
  );
  assert.equal(legacyWaitingHref(open), null);
  assert.equal(legacyWaitingHref({ ...open, tab: "mine" }), null);
  assert.equal(legacyWaitingHref({ ...open, tab: ["waiting", "mine"] }), null, "двойной параметр дальше отклонит страница");
});

const ACTOR = Object.freeze({
  authUserId: "42900000-0000-4000-8000-000000000001", profileId: "42900000-0000-4000-8000-000000000002",
  membershipId: "42900000-0000-4000-8000-000000000003", organizationId: "42900000-0000-4000-8000-000000000004",
  displayName: "Синтетический сотрудник", email: "tabs@example.test",
  systemRole: "staff", assignments: [], permissionKeys: ["communication.read.full"], presentationRole: null, platformAccessVersion: 1,
});

function recordingClient() {
  const calls = [];
  return {
    calls,
    client: { schema: () => ({ rpc: (functionName, args) => { calls.push({ functionName, args }); return Promise.resolve({ data: [], error: null }); } }) },
  };
}

test("вкладки: чтение «Мои» идёт в отдельную функцию базы, остальные - в прежнюю", async () => {
  const mine = recordingClient();
  await listPlatformConversations(ACTOR, { mineOnly: true, query: "Анна", unansweredFirst: true, cursor: { sortAt: "2026-12-11T08:00:00+00:00", id: "42900000-0000-4000-8000-0000000000a1", waiting: true } }, { client: mine.client });
  assert.equal(mine.calls.length, 1);
  assert.equal(mine.calls[0].functionName, "staff_communication_mine_page");
  assert.equal(mine.calls[0].args.p_organization_id, ACTOR.organizationId);
  assert.equal(mine.calls[0].args.p_query, "Анна");
  assert.equal(mine.calls[0].args.p_unanswered_first, true);
  assert.equal(mine.calls[0].args.p_before_waiting, true, "курсор «Неотвеченных» доезжает до базы");
  assert.ok(!("p_status" in mine.calls[0].args) && !("p_conversation_id" in mine.calls[0].args), "лишних аргументов у функции «Мои» нет");

  const waiting = recordingClient();
  await listPlatformConversations(ACTOR, { waitingOnly: true }, { client: waiting.client });
  assert.equal(waiting.calls[0].functionName, "staff_communication_page");
  assert.equal(waiting.calls[0].args.p_waiting_only, true);

  const all = recordingClient();
  await listPlatformConversations(ACTOR, {}, { client: all.client });
  assert.equal(all.calls[0].functionName, "staff_communication_page");
  assert.equal(all.calls[0].args.p_waiting_only, false);
});

test("вкладка «Мои»: ограничение роли (очередь) доезжает до базы вместе с фильтром", async () => {
  const mine = recordingClient();
  await listPlatformConversations(ACTOR, { mineOnly: true, queue: "sales" }, { client: mine.client });
  assert.equal(mine.calls[0].args.p_queue, "sales");
});

test("вкладка «Мои»: строка чата из базы несёт пустые поля «Ранее» и разбирается в список", async () => {
  // Форма ответа staff_communication_mine_page: у каждой строки есть три служебных поля «Ранее», у строки чата они пустые.
  const at = "2026-12-11T08:00:00+00:00";
  const chat = (n, direction) => ({
    conversation_id: `42900000-0000-4000-8000-0000000000b${n}`, student_case_id: null, queue: "sales", status: "open",
    subject: "Синтетический чат", waha_session_name: null, kommo_account_id: null, kommo_conversation_id: null,
    amocrm_account_id: null, amocrm_lead_id: null, amocrm_contact_id: null, created_at: at, sort_at: at,
    last_message_direction: direction, last_message_at: at, waiting_since: direction === "inbound" ? at : null,
    resume_sort_at: null, resume_conversation_id: null, resume_waiting: null,
  });
  const stop = { ...Object.fromEntries(Object.keys(chat(0, null)).map(key => [key, null])), resume_sort_at: at, resume_conversation_id: "42900000-0000-4000-8000-0000000000a1" };
  const client = { schema: () => ({ rpc: () => Promise.resolve({ data: [chat(2, "inbound"), chat(1, "outbound"), stop], error: null }) }) };
  const page = await listPlatformConversations(ACTOR, { mineOnly: true }, { client });
  assert.deepEqual(page.rows.map(row => row.id), ["42900000-0000-4000-8000-0000000000b2", "42900000-0000-4000-8000-0000000000b1"]);
  assert.equal(page.hasNext, true);
  assert.deepEqual({ ...page.nextCursor }, { sortAt: at, id: "42900000-0000-4000-8000-0000000000a1" });
});

test("вкладка «Мои»: служебная строка потолка чтения становится курсором «Ранее», а не строкой списка", async () => {
  const resume = { conversation_id: null, resume_sort_at: "2026-12-11T08:00:00+00:00", resume_conversation_id: "42900000-0000-4000-8000-0000000000a1", resume_waiting: false };
  const client = { schema: () => ({ rpc: () => Promise.resolve({ data: [resume], error: null }) }) };
  const page = await listPlatformConversations(ACTOR, { mineOnly: true, unansweredFirst: true }, { client });
  assert.equal(page.rows.length, 0);
  assert.equal(page.hasNext, true);
  assert.deepEqual({ ...page.nextCursor }, { sortAt: "2026-12-11T08:00:00+00:00", id: "42900000-0000-4000-8000-0000000000a1", waiting: false });
  const broken = { schema: () => ({ rpc: () => Promise.resolve({ data: [{ ...resume, resume_sort_at: null }], error: null }) }) };
  await assert.rejects(() => listPlatformConversations(ACTOR, { mineOnly: true }, { client: broken }));
});
