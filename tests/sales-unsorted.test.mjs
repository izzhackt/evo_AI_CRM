import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { marketingLeadFilterParams, parseMarketingLeadFilters } from "../src/lib/marketing-contract.ts";
import { leadRowStageWord } from "../src/lib/marketing-view.ts";
import { isSalesUnsorted, SALES_STAGE_TITLE, SALES_UNSORTED_TITLE } from "../src/lib/sales-pipeline-steps.ts";
import { aiLeadLine } from "../src/lib/v3/ai-agent-memory.ts";
import { salesBoardFunnel } from "../src/lib/v3/sales-board-funnel.ts";
import { parseSalesUnsorted, unsortedForBoard } from "../src/lib/v3/sales-unsorted.ts";
import { salesStageChip } from "../src/lib/v3/stages.ts";

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = (n, extra = {}) => ({
  lead_id: ID(n), conversation_id: ID(100 + n), name: `Вымышленный клиент ${n}`, last_text: "Интересует Малайзия",
  last_at: "2026-12-26T09:00:00+00:00", ...extra,
});
const answer = (rows, extra = {}) => ({ eligible: true, total: rows.length, rows, ...extra });
const WHOLE_BOARD = { due: "all", assignment: "all", owner: null, query: null };

test("a row keeps its chat and message; a file without a caption has no text; new keys are ignored", () => {
  const parsed = parseSalesUnsorted(answer([row(1, { channel: "whatsapp" }), row(2, { last_text: null, name: " " })], { later: 1 }));
  assert.equal(parsed.total, 2);
  assert.equal(parsed.rows[0].conversationId, ID(101));
  assert.deepEqual([parsed.rows[0].channel, parsed.rows[1].channel], ["whatsapp", "whatsapp"], "без ключа — WhatsApp");
  assert.equal(parseSalesUnsorted(answer([row(3, { channel: "instagram" })])).rows[0].channel, "instagram");
  assert.equal(parsed.rows[0].lastText, "Интересует Малайзия");
  assert.deepEqual([parsed.rows[1].lastText, parsed.rows[1].name], [null, "Лид без имени"]);
  // Имя из одних невидимых знаков (заполнитель хангыля, вариант начертания) — тоже без имени; эмодзи — видимое имя.
  assert.equal(parseSalesUnsorted(answer([row(4, { name: "\u3164 \ufe0f" })])).rows[0].name, "Лид без имени");
  assert.equal(parseSalesUnsorted(answer([row(5, { name: "🦭" })])).rows[0].name, "🦭");
});

test("no column for someone who is not eligible or for a broken answer", () => {
  assert.equal(parseSalesUnsorted({ eligible: false, total: 0, rows: [] }), null);
  assert.equal(parseSalesUnsorted(null), null);
  assert.equal(parseSalesUnsorted(answer([row(1, { lead_id: "x" })])), null);
  assert.equal(parseSalesUnsorted(answer([row(1, { last_at: "вчера" })])), null);
});

test("the column stands on the whole board and on «Без ответственного», and leaves with a filter", () => {
  const unsorted = parseSalesUnsorted(answer([row(1)]));
  assert.equal(unsortedForBoard(unsorted, WHOLE_BOARD), unsorted);
  assert.equal(unsortedForBoard(unsorted, { ...WHOLE_BOARD, assignment: "unassigned" }), unsorted);
  for (const change of [{ due: "today" }, { assignment: "mine" }, { owner: ID(9) }]) {
    assert.equal(unsortedForBoard(unsorted, { ...WHOLE_BOARD, ...change }), null, JSON.stringify(change));
  }
  assert.equal(unsortedForBoard(null, WHOLE_BOARD), null);
});

test("search narrows the column by name or message", () => {
  const unsorted = parseSalesUnsorted(answer([row(1), row(2, { name: "Другой человек", last_text: "Китай" })]));
  const byText = unsortedForBoard(unsorted, { ...WHOLE_BOARD, query: "кита" });
  assert.deepEqual([byText.total, byText.rows[0].leadId], [1, ID(2)]);
  assert.equal(unsortedForBoard(unsorted, { ...WHOLE_BOARD, query: "вымышленный" }).rows[0].leadId, ID(1));
  assert.equal(unsortedForBoard(unsorted, { ...WHOLE_BOARD, query: "нет такого" }).total, 0);
});

test("search keeps the leads the database found, and knows the column and channel words", () => {
  const unsorted = parseSalesUnsorted(answer([row(1), row(2, { name: "Семён", channel: "instagram", last_text: null })]));
  const found = (query, ids) => unsortedForBoard(unsorted, { ...WHOLE_BOARD, query }, ids).rows.map((item) => item.leadId);
  // Номер знает только база: без её ответа по «0…» колонка ничего не находит.
  assert.deepEqual(found("0701000111"), []);
  assert.deepEqual(found("0701000111", new Set([ID(2)])), [ID(2)]);
  assert.deepEqual(found("семен"), [ID(2)], "«е» и «ё» — одно");
  assert.deepEqual(found("Instagram"), [ID(2)]);
  assert.deepEqual(found("неразобр"), [ID(1), ID(2)]);
  assert.deepEqual(found("раз"), [], "название колонки находится только от начала слова");
});

test("a test lead keeps its card in the column but is not in its number (№46)", () => {
  const unsorted = parseSalesUnsorted(answer([row(1, { is_test: false }), row(2, { name: "Тестовая проверка", is_test: true })], { total: 1 }));
  assert.deepEqual([unsorted.total, unsorted.rows.map((one) => one.isTest === true)], [1, [false, true]]);
  // Поиск считает так же: найденный тестовый лид показан, а в числе его нет.
  const found = unsortedForBoard(unsorted, { ...WHOLE_BOARD, query: "тестовая" });
  assert.deepEqual([found.total, found.rows.length], [0, 1]);
  assert.equal(unsortedForBoard(unsorted, { ...WHOLE_BOARD, query: "малайзия" }).total, 1);
});

test("a first-stage lead that nobody has is «Неразобранное», never «Лид распределён»", () => {
  assert.equal(isSalesUnsorted("new", null), true);
  assert.equal(isSalesUnsorted("new", ID(1)), false);
  assert.equal(isSalesUnsorted("new", undefined), false, "не прочитали ведущего — не утверждаем");
  assert.equal(isSalesUnsorted("qualified", null), false);
  // Шапка чата.
  assert.equal(salesStageChip("new", null).label, SALES_UNSORTED_TITLE);
  assert.equal(salesStageChip("new", null).unsorted, true, "панель лида не предлагает «Сменить этап»");
  assert.ok(!salesStageChip("new", ID(1)).unsorted);
  assert.equal(salesStageChip("new", ID(1)).label, SALES_STAGE_TITLE.new);
  assert.equal(salesStageChip("new", undefined), null);
  assert.equal(salesStageChip("qualified", undefined).label, SALES_STAGE_TITLE.qualified);
  assert.equal(salesStageChip("closed", undefined).phase, null);
  // Таблица «Маркетинга».
  const row = { stage: "new", lifecycleState: "open", owner: null };
  assert.equal(leadRowStageWord(row, SALES_STAGE_TITLE), SALES_UNSORTED_TITLE);
  assert.equal(leadRowStageWord({ ...row, owner: { membershipId: ID(1), name: "Вымышленный сотрудник" } }, SALES_STAGE_TITLE), SALES_STAGE_TITLE.new);
  assert.equal(leadRowStageWord({ stage: "closed", lifecycleState: "disqualified", owner: null }, SALES_STAGE_TITLE), "Отказ");
});

test("«Отчёт» по этапам: лиды без ответственного — своя строка «Неразобранное», а не «Лид распределён»", () => {
  const stages = ["new", "qualified"].map((key) => ({ key, title: SALES_STAGE_TITLE[key], gate: false, terminal: false }));
  const lead = (stageKey, owner) => ({ stageKey, workflow: { currentOwnerMembershipId: owner } });
  const funnel = (...leads) => salesBoardFunnel({ leads, truncated: false }, stages);
  const read = funnel(lead("new", null), lead("new", null), lead("new", ID(1)), lead("qualified", null));
  assert.deepEqual(read.stages.map((stage) => [stage.name, stage.value]),
    [[SALES_UNSORTED_TITLE, 2], [SALES_STAGE_TITLE.new, 1], [SALES_STAGE_TITLE.qualified, 1]]);
  assert.equal(read.working, 4, "сколько в работе, не меняется");
  assert.deepEqual(funnel(lead("new", ID(1))).stages.map((stage) => stage.name), [SALES_STAGE_TITLE.new, SALES_STAGE_TITLE.qualified],
    "таких нет (или роли они не открыты) — строки нет, а не «0»");
});

test("фильтр «Этап» «Маркетинга»: «Неразобранное» — код unsorted", () => {
  const filters = parseMarketingLeadFilters({ stage: "unsorted" });
  assert.equal(filters.stage, "unsorted");
  assert.deepEqual(marketingLeadFilterParams(filters), { stage: "unsorted" });
});

test("память ИИ в чате: «Неразобранное» только у лида на первом этапе без ответственного", () => {
  const lead = { name: "Вымышленный клиент", interestDirection: null, stage: "new" };
  assert.equal(aiLeadLine(lead, true), `Вымышленный клиент · ${SALES_UNSORTED_TITLE}`);
  assert.equal(aiLeadLine(lead), `Вымышленный клиент · ${SALES_STAGE_TITLE.new}`);
  assert.equal(aiLeadLine({ ...lead, stage: "qualified" }, true), `Вымышленный клиент · ${SALES_STAGE_TITLE.qualified}`);
});

test("досье ИИ-агентов называет такого лида тем же словом, что и экраны", () => {
  const migrations = new URL("../supabase/migrations/", import.meta.url);
  const name = readdirSync(migrations).find((file) => file.endsWith("_platform_sales_unsorted_labels.sql"));
  const written = [...readFileSync(new URL(name, migrations), "utf8").matchAll(/THEN '([^']+)'/gu)].map(([, word]) => word);
  assert.deepEqual(written, [SALES_UNSORTED_TITLE, SALES_UNSORTED_TITLE], "досье лида и досье дела");
});
