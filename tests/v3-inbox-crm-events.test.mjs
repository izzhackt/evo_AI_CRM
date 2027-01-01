// События CRM в ленте чата «WhatsApp» (владелец 11.12.2026, миграция 432): разбор ответа базы, слова, порядок в ленте и
// правило «событие — не новое сообщение». Данные синтетические. Что и кому отдаёт база, проверяет
// supabase/tests/platform_lead_timeline_events.sql.
import assert from "node:assert/strict";
import test from "node:test";

import { feedEntries, newestFeedKey } from "../src/components/staff/inbox/feed-entries.ts";
import {
  chatCallStatus, freshCallIds, inboxCallSignatureParts, mergeInboxCalls, toInboxCalls,
} from "../src/lib/v3/inbox-calls.ts";
import { readInboxLeadCalls } from "../src/lib/v3/inbox-calls-source.ts";
import { leadCallsFailure } from "../src/lib/v3/telephony-lead-calls.ts";
import { inboxPulseSignature } from "../src/lib/v3/whatsapp-chat.ts";
import { leadTimelineInView, mergeLeadTimelineEvents, parseLeadTimelineEvents } from "../src/lib/v3/lead-timeline.ts";
import { leadTimelineLine } from "../src/lib/v3/wording.ts";

const row = (code, occurredAt, payload = {}, actorName = "Бермет Синтетическая") => ({
  code, occurredAt, actorMembershipId: "11111111-1111-4111-8111-111111111111", actorName, payload,
});
const message = (n, createdAt, inbound = true) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`, inbound, body: `m${n}`, createdAt, origin: inbound ? "client" : "crm",
  senderName: null, senderIsViewer: false, ack: null, media: [],
});

test("известные коды разбираются в строки со словами; время и исполнитель на месте", () => {
  const events = parseLeadTimelineEvents([
    row("stage_changed", "2026-10-06T08:20:00.000Z", { stageKey: "meeting_scheduled" }),
    row("owner_changed", "2026-10-06T09:02:00.000Z", { ownerName: "Айгерим Синтетическая" }, null),
    row("task_created", "2026-10-06T10:10:00.000Z", { title: "Позвонить завтра" }),
    row("task_done", "2026-10-06T11:00:00.000Z", { title: "Позвонить завтра" }),
    row("sale_conditions_saved", "2026-10-06T12:00:00.000Z"),
    row("handoff_completed", "2026-10-06T13:00:00.000Z"),
    row("handoff_completed", "2026-10-06T14:00:00.000Z", {}, null),
  ]);
  assert.deepEqual(events.map((event) => event.text), [
    "Этап: Назначена встреча · Бермет С.",
    "Ответственный: Айгерим С.",
    "Задача: Позвонить завтра",
    "Задача выполнена: Позвонить завтра",
    "Условия продажи сохранены · Бермет С.",
    "Передан в поступление · Бермет С.",
    "Передан в поступление",
  ]);
  assert.equal(events[0].actorName, "Бермет Синтетическая");
});

test("неизвестный код, неизвестный этап и пустые данные не рисуются; сырой ключ на экран не попадает", () => {
  const events = parseLeadTimelineEvents([
    row("lead_exploded", "2026-10-06T08:20:00.000Z"),
    row("stage_changed", "2026-10-06T08:21:00.000Z", { stageKey: "meeting_scheduled_v9" }),
    row("task_created", "2026-10-06T08:22:00.000Z", { title: "   " }),
    row("owner_changed", "2026-10-06T08:23:00.000Z", { ownerName: null }),
    row("stage_changed", "не время", { stageKey: "new" }),
    { occurredAt: "2026-10-06T08:24:00.000Z" },
    "мусор",
    null,
  ]);
  assert.equal(events.length, 0);
  assert.equal(leadTimelineLine("unknown_code", {}, "Бермет Синтетическая"), null);
  assert.deepEqual(parseLeadTimelineEvents({ not: "an array" }), []);
});

test("читатель терпим к лишним ключам, но слово без исполнителя остаётся строкой", () => {
  const [event] = parseLeadTimelineEvents([{ ...row("stage_changed", "2026-10-06T08:20:00.000Z", { stageKey: "new", extra: 1 }, null), futureField: true }]);
  assert.equal(event.text, "Этап: Лид распределён");
});

test("лента: события стоят между сообщениями по времени, день не дублируется, очередь отправки не теряется", () => {
  const events = parseLeadTimelineEvents([row("stage_changed", "2026-10-06T04:30:00.000Z", { stageKey: "qualified" })]);
  const entries = feedEntries(
    [message(1, "2026-10-06T04:12:00.000Z"), message(2, "2026-10-06T05:00:00.000Z", false)],
    [], events, "2026-10-06T10:00:00.000Z", false,
  );
  assert.deepEqual(entries.map((entry) => entry.kind), ["day", "message", "event", "message"]);
});

test("пока выше есть ещё сообщения, событие старше самого раннего загруженного не показывается", () => {
  const events = parseLeadTimelineEvents([
    row("stage_changed", "2026-10-05T04:30:00.000Z", { stageKey: "contacting" }),
    row("stage_changed", "2026-10-06T04:30:00.000Z", { stageKey: "qualified" }),
  ]);
  const loaded = [message(1, "2026-10-06T04:12:00.000Z")];
  assert.equal(feedEntries(loaded, [], events, "2026-10-06T10:00:00.000Z", true).filter((entry) => entry.kind === "event").length, 1);
  assert.equal(feedEntries(loaded, [], events, "2026-10-06T10:00:00.000Z", false).filter((entry) => entry.kind === "event").length, 2);
  assert.equal(leadTimelineInView(events, null, false).length, 0);
});

test("событие в конце ленты не считается новым сообщением: ключ «самого нового» остаётся за сообщением", () => {
  const events = parseLeadTimelineEvents([row("task_created", "2026-10-06T09:00:00.000Z", { title: "Позвонить" })]);
  const entries = feedEntries([message(1, "2026-10-06T04:12:00.000Z")], [], events, "2026-10-06T10:00:00.000Z", false);
  assert.equal(entries.at(-1).kind, "event");
  assert.equal(newestFeedKey(entries), "m:00000000-0000-4000-8000-000000000001");
  const without = feedEntries([message(1, "2026-10-06T04:12:00.000Z")], [], [], "2026-10-06T10:00:00.000Z", false);
  assert.equal(newestFeedKey(entries), newestFeedKey(without));
  assert.equal(newestFeedKey([]), "");
});

test("повторная загрузка не дублирует события и сохраняет порядок", () => {
  const a = parseLeadTimelineEvents([row("task_created", "2026-10-06T09:00:00.000Z", { title: "Позвонить" })]);
  const b = parseLeadTimelineEvents([
    row("stage_changed", "2026-10-06T08:00:00.000Z", { stageKey: "qualified" }),
    row("task_created", "2026-10-06T09:00:00.000Z", { title: "Позвонить" }),
  ]);
  const merged = mergeLeadTimelineEvents(a, b);
  assert.equal(merged.length, 2);
  assert.ok(merged[0].at < merged[1].at);
});

test("причина передачи появилась после выката базы (518): открытый чат меняет строку, а не добавляет вторую", () => {
  const handover = (payload) => parseLeadTimelineEvents([row("owner_changed", "2026-10-06T08:00:00.000Z", { ownerName: "Айгерим Синтетическая", ...payload })]);
  const merged = mergeLeadTimelineEvents(handover({}), handover({ reason: "Уходит в отпуск" }));
  assert.equal(merged.length, 1);
  assert.match(merged[0].text, /причина: Уходит в отпуск/u);
});

// --- Звонки лида в ленте чата (владелец 26.12.2026). Что отдаёт база — supabase/tests/platform_telephony_lead_feed.sql.

const callRow = (n, fields = {}) => ({
  callId: `22222222-2222-4222-8222-00000000000${n}`, direction: "out", state: "ended", outcome: "answered", outcomeSource: "webhook",
  startedAt: "2026-10-06T04:30:00+00:00", answeredAt: null, endedAt: null, talkSeconds: 65, phone: "+996 555 00 00 01",
  managerName: "Бермет Синтетическая", participants: [], recording: "available", resultCode: null, resultAt: null,
  resultByName: null, callbackOn: null, resultEditable: true, ...fields,
});
const ready = (calls) => ({
  status: "ready", canSetResult: true, hasMore: false, calls,
  recordings: Object.fromEntries(calls.map((call) => [call.callId, { canListen: true, legs: [] }])),
});
const callsIn = (entries) => entries.filter((entry) => entry.kind === "call").map((entry) => entry.call.callId.at(-1));

test("звонки встают в ленту по разобранному времени, а не по строке, и не считаются новым сообщением", () => {
  // «10:20+06:00» строкой больше «04:30Z», а по времени раньше.
  const { calls } = toInboxCalls(ready([callRow(1, { startedAt: "2026-10-06T10:20:00+06:00" }), callRow(2, { startedAt: "2026-10-06T06:00:00.5+00:00" })]), false);
  const messages = [message(1, "2026-10-06T04:12:00.000Z"), message(2, "2026-10-06T04:30:00.000Z"), message(3, "2026-10-06T05:00:00.000Z")];
  const entries = feedEntries(messages, [], [], "2026-10-06T10:00:00.000Z", false, calls);
  assert.deepEqual(entries.map((entry) => entry.kind), ["day", "message", "call", "message", "message", "call"]);
  assert.equal(newestFeedKey(entries), `m:${messages[2].id}`);
});

test("пока выше есть ещё сообщения, ранний звонок ждёт «Показать ранее»; страницы склеиваются без повторов", () => {
  const newest = toInboxCalls(ready([callRow(1), callRow(2, { startedAt: "2026-10-04T04:00:00+00:00" })]), false);
  const loaded = [message(1, "2026-10-06T04:12:00.000Z")];
  assert.deepEqual(callsIn(feedEntries(loaded, [], [], "2026-10-06T10:00:00.000Z", true, newest.calls)), ["1"]);
  const older = toInboxCalls(ready([callRow(2, { startedAt: "2026-10-04T04:00:00+00:00" }), callRow(3, { startedAt: "2026-10-03T04:00:00+00:00" })]), false);
  const merged = mergeInboxCalls(newest, older);
  assert.deepEqual(callsIn(feedEntries(loaded, [], [], "2026-10-06T10:00:00.000Z", false, merged.calls)), ["3", "2", "1"]);
  // Свежая строка заменяет прежнюю; неудачное чтение не стирает показанное и говорит о себе; «не читались» ничего не меняет.
  const failed = mergeInboxCalls(merged, toInboxCalls({ status: "unavailable" }, false));
  assert.equal(failed.status, "unavailable");
  assert.equal(failed.calls.length, 3);
  assert.equal(mergeInboxCalls(merged, null), merged);
  assert.equal(toInboxCalls({ status: "off" }, false), null);
});

test("просмотр роли: ни записей для плеера, ни кнопок итога; кнопки сразу видны у двух последних без итога", () => {
  const state = ready([callRow(1), callRow(2, { startedAt: "2026-10-05T04:00:00+00:00" }), callRow(3, { startedAt: "2026-10-04T04:00:00+00:00" })]);
  const preview = toInboxCalls(state, true);
  assert.ok(preview.calls.every((call) => call.recordings === null && !call.resultEditable));
  assert.equal(freshCallIds(preview.calls).size, 0);
  assert.deepEqual([...freshCallIds(toInboxCalls(state, false).calls)].map((id) => id.at(-1)), ["1", "2"]);
});

test("слова итога: «Не дозвонился», пропущенный входящий — проблема, разговор с длительностью", () => {
  assert.deepEqual(chatCallStatus(callRow(1, { outcome: "busy", talkSeconds: null })), { text: "Не дозвонился", danger: false });
  assert.deepEqual(chatCallStatus(callRow(1, { direction: "in", outcome: "cancelled", talkSeconds: null })), { text: "Пропущен", danger: true });
  assert.equal(chatCallStatus(callRow(1)).text, "Разговор · 1\u00A0мин 05\u00A0с");
  assert.equal(chatCallStatus(callRow(1, { state: "ringing", outcome: null })).text, "Идёт вызов");
});

test("подпись опроса меняется, когда звонок появился или закончился; без звонков она прежняя", () => {
  const signature = (state) => inboxPulseSignature(["m", ...inboxCallSignatureParts(state)]);
  const ringing = ready([callRow(1, { state: "ringing", outcome: null, talkSeconds: null, recording: "none" })]);
  assert.equal(signature(null), signature(ready([])));
  assert.equal(signature(null), signature({ status: "off" }));
  assert.notEqual(signature(ready([])), signature(ringing));
  assert.notEqual(signature(ringing), signature(ready([callRow(1)])));
  // Права кнопок и ноги записей подпись не трогают: опрос читает без них и должен совпасть со страницей.
  assert.equal(signature(ready([callRow(1)])), signature({ ...ready([callRow(1, { resultEditable: false })]), recordings: undefined }));
});

test("звонки читаются только у чата с лидом и тому, кто видит продажи; сбой чтения не роняет чат", async () => {
  const actor = (permissionKeys) => ({ systemRole: "staff", presentationRole: null, permissionKeys });
  const asked = [];
  const read = async (_actor, leadId) => { asked.push(leadId); return ready([]); };
  const window = { since: null, until: null };
  const options = { recordings: true };
  assert.equal(await readInboxLeadCalls(actor(["lead.read"]), null, window, options, read), null);
  assert.equal(await readInboxLeadCalls(actor(["communication.read.full"]), "lead", window, options, read), null);
  assert.deepEqual(asked, []);
  assert.equal((await readInboxLeadCalls(actor(["lead.read"]), "lead", window, options, read)).status, "ready");
  const broken = async () => { throw new Error("synthetic"); };
  assert.deepEqual(await readInboxLeadCalls(actor(["lead.read"]), "lead", window, options, broken), { status: "unavailable" });
});

test("чат: отказ базы по лиду (42501) — ни звонков, ни «не загрузились», ни в подписи; прочие ошибки и лента лида — как были", async () => {
  const actor = { systemRole: "staff", presentationRole: null, permissionKeys: ["lead.read"] };
  const readWith = (code) => readInboxLeadCalls(actor, "lead", { since: null, until: null }, { recordings: false },
    async (_actor, _lead, _window, options) => leadCallsFailure({ code }, options.refusalIsOff));
  const refused = await readWith("42501");
  assert.equal(toInboxCalls(refused, false), null);
  assert.deepEqual(inboxCallSignatureParts(refused), []);
  for (const code of ["22023", "57014", undefined]) assert.equal(toInboxCalls(await readWith(code), false).status, "unavailable", String(code));
  // Лента лида флаг не передаёт.
  assert.equal(leadCallsFailure({ code: "42501" }).status, "unavailable");
});

test("заметки стоят в ленте по времени, не считаются новым сообщением и ждут «Показать ранее», как события", () => {
  const note = (id, at) => ({ id, at, author: "Бермет Синтетическая", body: `n${id}` });
  const messages = [message(1, "2026-10-06T08:00:00.000Z"), message(2, "2026-10-06T10:00:00.000Z")];
  const notes = [note("b", "2026-10-06T11:00:00.000Z"), note("a", "2026-10-06T09:00:00.000Z"), note("old", "2026-10-05T09:00:00.000Z")];
  const all = feedEntries(messages, [], [], "2026-10-06T12:00:00.000Z", false, [], notes);
  assert.deepEqual(all.filter((entry) => entry.kind !== "day").map((entry) => entry.key),
    ["n:old", `m:${messages[0].id}`, "n:a", `m:${messages[1].id}`, "n:b"]);
  assert.equal(newestFeedKey(all), `m:${messages[1].id}`);
  const windowed = feedEntries(messages, [], [], "2026-10-06T12:00:00.000Z", true, [], notes);
  assert.ok(!windowed.some((entry) => entry.key === "n:old"));
  assert.ok(windowed.some((entry) => entry.key === "n:a"));
});

test("«Результат» задачи приходит только у выполнения; без него и у других строк его нет", () => {
  const events = parseLeadTimelineEvents([
    row("task_created", "2026-10-06T10:00:00.000Z", { title: "Позвонить", result: "чужое поле" }),
    row("task_done", "2026-10-06T11:00:00.000Z", { title: "Позвонить", result: "Пока не берёт" }),
    row("task_done", "2026-10-06T12:00:00.000Z", { title: "Отправить подборку", result: null }),
  ]);
  assert.deepEqual(events.map((event) => event.result), [null, "Пока не берёт", null]);
});
