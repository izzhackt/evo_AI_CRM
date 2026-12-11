// «/» в поле ответа WhatsApp: чистая логика (где «/», какие ответы подходят, что вставится). Данные выдуманные.
import assert from "node:assert/strict";
import test from "node:test";

import {
  applyQuickReply,
  filterQuickReplies,
  findSlashTrigger,
  parseQuickReplies,
  previewLine,
} from "../src/lib/v3/quick-replies.ts";

const REPLIES = [
  { id: "a", title: "Реквизиты для оплаты", body: "Оплата на счёт 0000 0000.\nПришлите чек." },
  { id: "b", title: "Список вузов Китая", body: "Пекин, Шанхай, Ухань" },
  { id: "c", title: "Цены на обучение", body: "От 3000 долларов в год. Список вузов — отдельно." },
];

test("«/» открывается в начале поля и после пробела, но не внутри слова или адреса", () => {
  assert.deepEqual(findSlashTrigger("/цен", 4), { start: 0, end: 4, query: "цен" });
  assert.deepEqual(findSlashTrigger("Добрый день! /", 14), { start: 13, end: 14, query: "" });
  assert.deepEqual(findSlashTrigger("строка\n/вуз", 11), { start: 7, end: 11, query: "вуз" });
  assert.equal(findSlashTrigger("https://evo.test/цены", 21), null);
  assert.equal(findSlashTrigger("и/или", 5), null);
  assert.equal(findSlashTrigger("/цены уже набрано", 17), null, "после пробела запрос закончился");
});

test("запрос берётся до курсора, а не до конца текста", () => {
  assert.deepEqual(findSlashTrigger("/цены и вузы", 3), { start: 0, end: 3, query: "це" });
});

test("фильтр: заголовок с начала, потом слово, потом текст; ё и регистр не мешают", () => {
  assert.deepEqual(filterQuickReplies(REPLIES, "").map((r) => r.id), ["a", "b", "c"]);
  assert.deepEqual(filterQuickReplies(REPLIES, "ВУЗ").map((r) => r.id), ["b", "c"], "слово в заголовке выше, чем слово в тексте");
  assert.deepEqual(filterQuickReplies(REPLIES, "цен").map((r) => r.id), ["c"]);
  assert.deepEqual(filterQuickReplies(REPLIES, "чек").map((r) => r.id), ["a"], "ищет и по тексту");
  assert.deepEqual(filterQuickReplies(REPLIES, "несуществует"), []);
  assert.deepEqual(filterQuickReplies([{ id: "x", title: "Ёлка", body: "тест" }], "елка").map((r) => r.id), ["x"]);
});

test("вставка заменяет «/запрос» текстом ответа и ставит курсор за него", () => {
  const text = "Здравствуйте! /цен";
  const trigger = findSlashTrigger(text, text.length);
  const result = applyQuickReply(text, trigger, REPLIES[2]);
  assert.equal(result.value, "Здравствуйте! От 3000 долларов в год. Список вузов — отдельно.");
  assert.equal(result.caret, result.value.length);
  const middle = applyQuickReply("/ц хвост", findSlashTrigger("/ц хвост", 2), REPLIES[1]);
  assert.equal(middle.value, "Пекин, Шанхай, Ухань хвост");
  assert.equal(middle.caret, "Пекин, Шанхай, Ухань".length);
});

test("чтение терпимо к лишним полям и пропускает битые и слишком длинные строки", () => {
  const parsed = parseQuickReplies([
    { id: "1", title: " Цены ", body: "текст", extra: true },
    { id: "2", title: "", body: "нет заголовка" },
    { id: "3", title: "Пусто", body: "   " },
    { id: "4", title: "Длинный", body: "я".repeat(3001) },
    { id: 5, title: "Не строка", body: "x" },
    null,
  ]);
  assert.deepEqual(parsed, [{ id: "1", title: "Цены", body: "текст" }]);
  assert.deepEqual(parseQuickReplies({ not: "a list" }), []);
});

test("предпросмотр — одна строка", () => {
  assert.equal(previewLine("Оплата.\n\n  Пришлите   чек."), "Оплата. Пришлите чек.");
});
