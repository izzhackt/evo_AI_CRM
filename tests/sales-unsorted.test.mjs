import assert from "node:assert/strict";
import { test } from "node:test";

import { parseSalesUnsorted, unsortedForBoard } from "../src/lib/v3/sales-unsorted.ts";

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = (n, extra = {}) => ({
  lead_id: ID(n), conversation_id: ID(100 + n), name: `Вымышленный клиент ${n}`, last_text: "Интересует Малайзия",
  last_at: "2026-12-26T09:00:00+00:00", ...extra,
});
const answer = (rows, extra = {}) => ({ eligible: true, total: rows.length, rows, ...extra });
const WHOLE_BOARD = { stage: "all", due: "all", assignment: "all", owner: null, query: null };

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
  for (const change of [{ stage: "new" }, { due: "today" }, { assignment: "mine" }, { owner: ID(9) }]) {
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
