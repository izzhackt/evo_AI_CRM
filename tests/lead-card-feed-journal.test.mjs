// Лента карточки лида без переписки (проверка CRM 31.12.2026, п. 6 и 16): этап, ответственный с причиной передачи и задачи —
// те же события, что в ленте чата (432, 514). Настоящие `leadWorkParts` и строки ленты на синтетике.
//
//   node --experimental-strip-types --test tests/lead-card-feed-journal.test.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

import { parseLeadTimelineEvents } from "../src/lib/v3/lead-timeline.ts";

const require = createRequire(import.meta.url);
const leads = require("./e2e/numbers-static-render.cjs");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const row = (code, occurredAt, payload) => ({ code, occurredAt, actorMembershipId: "51400000-0000-4000-8000-000000000001",
  actorName: "Санжар Эскизов", payload });
const TIMELINE = parseLeadTimelineEvents([
  row("stage_changed", "2026-09-20T04:00:00.000Z", { stageKey: "potential" }),
  row("owner_changed", "2026-09-21T04:00:00.000Z", { ownerName: "Айгерим Условная", reason: "Клиент пишет вечером" }),
  row("task_created", "2026-09-22T04:00:00.000Z", { title: "Позвонить семье" }),
  row("task_done", "2026-09-24T04:00:00.000Z", { title: "Позвонить семье", result: "Договорились на среду" }),
  row("handoff_completed", "2026-09-25T04:00:00.000Z", {}),
]);

function feed(scenario, extra) {
  const built = leads.leadBuild(scenario, extra);
  const list = createElement("ol", null, built.parts.next.feed.rows);
  const html = renderToStaticMarkup(leads.withContexts(list, "/profile", `id=${leads.LEAD_ID}`));
  return { html, words: html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ") };
}

test("без переписки в ленте карточки — этап, ответственный с причиной и задача с результатом, новые сверху", () => {
  const { html, words } = feed("potential", { timeline: TIMELINE });
  assert.match(words, /Этап: Потенциальные лиды/u);
  assert.match(words, /Ответственный: Айгерим У\. · причина: Клиент пишет вечером/u);
  assert.match(words, /Позвонить семье/u);
  assert.match(words, /Результат.*Договорились на среду/u);
  assert.equal(html.match(/data-feed="task"/gu)?.length, 2, "задача поставлена и выполнена — две строки");
  assert.ok(words.indexOf("Договорились на среду") < words.indexOf("Этап: Потенциальные лиды"), "новые сверху");
});

test("передачу, уже названную полосой «Передача», журнал не повторяет; без событий лента прежняя", () => {
  // Передача есть только в журнале — строка из него; передача есть в полосе — одна строка ленты, без повтора из журнала.
  assert.match(feed("potential", { timeline: TIMELINE }).words, /Передан в поступление/u);
  const handed = feed("handed", { timeline: TIMELINE });
  assert.doesNotMatch(handed.words, /Передан в поступление/u);
  assert.equal(handed.words.match(/Передано в поступление/gu)?.length, 1);
  assert.doesNotMatch(feed("handed", {}).words, /Позвонить семье|Ответственный: Айгерим/u);
});
