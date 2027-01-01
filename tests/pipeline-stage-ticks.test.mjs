// Этапы «Воронки продаж» галочками (владелец 28.12.2026): выбор в адресе, что стоит на доске, цвета и страницы колонки «Проваленные».
//
//   node --conditions=react-server --experimental-strip-types --test tests/pipeline-stage-ticks.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";

import { PLATFORM_SALES_STAGES } from "../src/lib/platform-sales-contract.ts";
import { isConnectedPlatformApi } from "../src/lib/platform-route-contract.ts";
import { createClosedLeadsHandler } from "../src/lib/server/closed-leads-route-handlers.ts";
import { appendClosedLeads } from "../src/lib/v3/closed-leads-column.ts";
import { parsePipelineReturnTo, pipelineReturnHref } from "../src/lib/v3/pipeline-return.ts";
import { DEFAULT_STAGE_VIEW, parseStageView, stageViewParam, toggleAllStageTicks, toggleStageTick, WORKING_TICKS } from "../src/lib/v3/pipeline-stage-ticks.ts";

// Модуль панели «Фильтры» пишет импорты через «@/»: здесь они читаются из `src`.
registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith("@/")) return { shortCircuit: true, url: new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href };
  return next(specifier, context);
} });
const { pipelineFilterMenus, pipelineStageView, stageTickRows } = await import("../src/components/staff/pipeline-next/pipeline-stage-view.ts");

const ticksOf = (raw) => parseStageView(raw)?.ticks ?? null;

test("the address keeps the ticks: by default every working stage and not «Проваленные»; old one-stage links still open that stage", () => {
  for (const raw of [null, "", "all", "contacting"]) assert.deepEqual(ticksOf(raw), ["unsorted", ...PLATFORM_SALES_STAGES], String(raw));
  assert.deepEqual(ticksOf("qualified"), ["qualified"]);
  assert.deepEqual(ticksOf("closed.qualified.new"), ["new", "qualified", "closed"], "порядок — как у колонок");
  assert.deepEqual(ticksOf("none"), []);
  assert.deepEqual(parseStageView("handed_off"), { handed: true, ticks: [] });
  for (const raw of ["nope", "new.nope", "new,qualified", "new.handed_off", "."]) assert.equal(parseStageView(raw), null, raw);
});

test("what is written to the address reads back the same, and the default leaves it clean", () => {
  for (const raw of ["new", "new.qualified", "all.closed", "closed", "none", "handed_off", "unsorted"]) assert.equal(stageViewParam(parseStageView(raw)), raw);
  assert.equal(stageViewParam(DEFAULT_STAGE_VIEW), null);
  assert.equal(stageViewParam({ handed: false, ticks: WORKING_TICKS }), null);
});

test("ticks: off and on again is the default; the top row clears everything, then ticks the working stages", () => {
  const off = toggleStageTick(DEFAULT_STAGE_VIEW, "region", true);
  assert.ok(!off.ticks.includes("region"));
  assert.equal(stageViewParam(toggleStageTick(off, "region", true)), null);
  assert.equal(stageViewParam(toggleStageTick(DEFAULT_STAGE_VIEW, "closed", true)), "all.closed");
  const none = toggleAllStageTicks(off);
  assert.equal(stageViewParam(none), "none");
  assert.equal(stageViewParam(toggleAllStageTicks(none)), null, "«Проваленные» сами не отмечаются");
  assert.equal(stageViewParam(toggleStageTick(parseStageView("handed_off"), "new", true)), "new", "из «Переданных» — в отмеченный этап");
  // У роли без «Неразобранного» все девять шагов — это «все рабочие»: параметра в адресе снова нет.
  assert.equal(stageViewParam(PLATFORM_SALES_STAGES.reduce((view, key) => toggleStageTick(view, key, false), none)), null);
});

test("a lead card returns to the board with the same ticks", () => {
  assert.equal(pipelineReturnHref("stage=new.qualified&x=1"), "/pipeline?stage=new.qualified");
  assert.equal(parsePipelineReturnTo("/pipeline?stage=all.closed"), "/pipeline?stage=all.closed");
  assert.equal(parsePipelineReturnTo("/pipeline?stage=new.nope"), null);
});

test("every stage of the list has its own colour, and its word on it is at least 4.5:1", () => {
  const css = readFileSync(new URL("../src/app/(staff)/staff.css", import.meta.url), "utf8");
  const luminance = (hex) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((part) => (part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)).reduce((sum, part, index) => sum + part * [0.2126, 0.7152, 0.0722][index], 0);
  const colours = Object.fromEntries([...css.matchAll(/--sales-stage-([a-z_]+):\s*(#[0-9a-f]{6});/gu)].map((match) => [match[1], match[2]]));
  assert.deepEqual(Object.keys(colours), [...WORKING_TICKS, "closed"]);
  assert.equal(new Set(Object.values(colours)).size, Object.keys(colours).length);
  for (const [key, colour] of Object.entries(colours)) {
    assert.ok((luminance(colour) + 0.05) / (luminance("#202020") + 0.05) >= 4.5, key);
    assert.ok(css.includes(`[data-stage="${key}"] { --sales-tone: var(--sales-stage-${key}); }`), key);
  }
});

test("«Ответственный» lists you once, as «Мои», and not by your own name (№49)", () => {
  const owners = [{ membershipId: "me", displayLabel: "Тестова Айгуль" }, { membershipId: "other", displayLabel: "Образцов Тимур" }];
  const options = (owner, viewerId = "me") => pipelineFilterMenus({ query: { q: null, due: "all", assignment: "all", owner, handed: "latest" },
    stage: null, dated: [], truncated: false, owners, viewerId }).find((menu) => menu.key === "owner").options;
  assert.deepEqual(options(null).map((option) => option.label), ["Все", "Мои", "Без ответственного", "Образцов Тимур"]);
  // A link with your own id is «Мои», not a stranger called «Выбранный сотрудник».
  assert.deepEqual(options("me").filter((option) => option.selected).map((option) => option.label), ["Мои"]);
  assert.deepEqual(options("other").filter((option) => option.selected).map((option) => option.label), ["Образцов Тимур"]);
  assert.deepEqual(options("someone-else").filter((option) => option.selected).map((option) => option.label), ["Выбранный сотрудник"]);
  assert.equal(options(null, null).length, 5, "без своего номера список прежний");
});

test("a test lead stands on the board but is in none of its numbers (№46)", () => {
  const lead = (id, stageKey, extra = {}) => ({ id, stageKey, due: "today", workflow: { currentOwnerMembershipId: "me" }, ...extra });
  const leads = [lead("1", "new"), lead("2", "new", { isTest: true }), lead("3", "qualified", { isTest: true })];
  const unsorted = { total: 1, rows: [{ leadId: "4" }, { leadId: "5", isTest: true }] };
  const data = { stages: ["new", "qualified"].map((key) => ({ key, title: key })), leads, unsorted, truncated: false,
    query: { q: null, due: "all", assignment: "all", owner: null, handed: "latest" } };
  const all = pipelineStageView(data, DEFAULT_STAGE_VIEW);
  assert.equal(all.count, 2, "один обычный лид на этапе и один в «Неразобранном»");
  assert.equal(all.leads.length, 3, "карточки тестовых остаются на доске");
  const rows = new Map(stageTickRows(data, DEFAULT_STAGE_VIEW, true).map((row) => [row.key, row.count]));
  assert.deepEqual([rows.get("unsorted"), rows.get("new"), rows.get("qualified")], [1, 1, 0]);
  const due = pipelineFilterMenus({ query: data.query, stage: null, dated: all.dated, truncated: false, owners: [] }).find((menu) => menu.key === "due");
  assert.equal(due.options.find((option) => option.key === "today").count, 1);
  // Этап «Неразобранное» не отмечен, а нашёлся только тестовый лид: пустой поиск всё равно не говорит, что лидов нет.
  const hidden = pipelineStageView({ ...data, unsorted: { total: 0, rows: [{ leadId: "5", isTest: true }] } }, parseStageView("qualified"));
  assert.ok(hidden.hiddenUnsorted > 0);
});

/* ---------------------------------------------------------------- колонка «Проваленные» */

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CURSOR = `2026-12-20T10:00:00.000000Z|${ID(50)}`;
const closed = (n) => ({ leadId: ID(n), name: `Вымышленный клиент ${n}`, ownerName: "Менеджер Первый", stageKey: "new", workflowVersion: "1",
  closedAt: "2026-12-20T10:00:00.000Z", reason: "budget", note: null, closedByName: null, canManage: true });
const URL_BASE = "https://crm.test/api/v3/pipeline/closed-leads";

test("the proxy lets the closed-leads read through, and only that exact path", () => {
  assert.equal(isConnectedPlatformApi("/api/v3/pipeline/closed-leads"), true);
  for (const path of ["/api/v3/pipeline", "/api/v3/pipeline/closed-leads/", "/api/v3/pipeline/closed-leads/x", "/api/v3/pipeline/open"]) assert.equal(isConnectedPlatformApi(path), false, path);
});

test("closed leads come one page at a time, by the cursor of the previous page", async () => {
  const calls = [];
  const get = createClosedLeadsHandler({ authorize: async () => ({}), read: async (_actor, options) => { calls.push(options); return { rows: [closed(1)], nextCursor: CURSOR }; }, photos: async () => null });
  const first = await get(new Request(URL_BASE));
  assert.equal(first.headers.get("cache-control"), "no-store");
  assert.deepEqual(await first.json(), { rows: [{ leadId: ID(1), name: "Вымышленный клиент 1", ownerName: "Менеджер Первый", closedAt: "2026-12-20T10:00:00.000Z", reason: "budget", note: null }], nextCursor: CURSOR });
  await get(new Request(`${URL_BASE}?cursor=${encodeURIComponent(CURSOR)}`));
  assert.deepEqual(calls, [{ cursor: null }, { cursor: CURSOR }], "одно чтение на страницу");
});

test("closed leads carry the photo of their chat, asked once for the page; a lead without one says so", async () => {
  const asked = [];
  const photo = "/api/v3/inbox/conversations/c/avatar?v=1111111111111111";
  const get = createClosedLeadsHandler({
    authorize: async () => ({}), read: async () => ({ rows: [closed(1), closed(2)], nextCursor: null }),
    photos: async (_actor, leadIds) => { asked.push(leadIds); return { byLead: new Map([[ID(1), photo]]), byConversation: new Map() }; },
  });
  const body = await (await get(new Request(URL_BASE))).json();
  assert.deepEqual(asked, [[ID(1), ID(2)]]);
  assert.deepEqual(body.rows.map((lead) => lead.photoUrl), [photo, null]);
});

test("closed leads: a refusal, a bad cursor and a failed read never look like an empty column", async () => {
  let reads = 0;
  const handler = (authorize, read = async () => { reads += 1; return { rows: [], nextCursor: null }; }) => createClosedLeadsHandler({ authorize, read, photos: async () => null });
  for (const code of [401, 403, 503]) assert.equal((await handler(async () => code)(new Request(URL_BASE))).status, code);
  for (const query of ["?cursor=x", "?cursor=", "?limit=100", `?cursor=${encodeURIComponent(CURSOR)}&limit=1`]) assert.equal((await handler(async () => ({}))(new Request(URL_BASE + query))).status, 400, query);
  assert.equal(reads, 0);
  assert.equal((await handler(async () => ({}), async () => { throw new Error("down"); })(new Request(URL_BASE))).status, 503);
});

test("closed test leads keep their card with the mark (№46); an unread mark leaves the rows as they are", async () => {
  const handler = (testIds) => createClosedLeadsHandler({ authorize: async () => ({}), read: async () => ({ rows: [closed(1), closed(2)], nextCursor: null }), photos: async () => null, testIds });
  const marked = await (await handler(async () => new Set([ID(2)]))(new Request(URL_BASE))).json();
  assert.deepEqual(marked.rows.map((lead) => lead.isTest === true), [false, true]);
  const unread = await (await handler(async () => null)(new Request(URL_BASE))).json();
  assert.deepEqual(unread.rows.map((lead) => "isTest" in lead), [false, false]);
});

test("the next page goes under the shown one without repeating a lead that moved between the reads", () => {
  assert.deepEqual(appendClosedLeads([closed(1), closed(2)], [closed(2), closed(3)]).map((lead) => lead.leadId), [ID(1), ID(2), ID(3)]);
});
