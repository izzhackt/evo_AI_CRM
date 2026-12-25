// События CRM в ленте чата «WhatsApp» (владелец 11.12.2026, миграция 432): разбор ответа базы, слова, порядок в ленте и
// правило «событие — не новое сообщение». Данные синтетические. Что и кому отдаёт база, проверяет
// supabase/tests/platform_lead_timeline_events.sql.
import assert from "node:assert/strict";
import test from "node:test";

import { feedEntries, newestFeedKey } from "../src/components/staff/inbox/feed-entries.ts";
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
