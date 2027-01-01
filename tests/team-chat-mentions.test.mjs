// «@» в командном чате (находка проверки 30.12): когда открывается список, кто в нём, что встаёт в поле и когда
// упоминание снимается. Имена выдуманы.
import assert from "node:assert/strict";
import test from "node:test";

import {
  TEAM_CHAT_MENTION_MENU_LIMIT, findMentionTrigger, insertMention, mentionCandidates, mentionToken, syncMentions,
} from "../src/lib/team-chat-mentions.ts";

const person = (membershipId, displayName) => ({ membershipId, displayName, role: null });
const A = person("a", "Айгерим Условная");
const B = person("b", "Айдай Примерова");
const C = person("c", "Санжар Эскизов");
const PEOPLE = [A, B, C];

test("«@» opens at the start or after a space, and the query stops at a space", () => {
  assert.deepEqual(findMentionTrigger("@", 1), { start: 0, end: 1, query: "" });
  assert.deepEqual(findMentionTrigger("Привет @ай", 10), { start: 7, end: 10, query: "ай" });
  assert.deepEqual(findMentionTrigger("строка\n@са", 10), { start: 7, end: 10, query: "са" });
  assert.equal(findMentionTrigger("mail@example.test", 17), null, "an address is not a mention");
  assert.equal(findMentionTrigger("@Айдай П. дальше", 16), null, "after a space the query is over");
});

test("suggestions search by name like the other lists and stay short", () => {
  assert.deepEqual(mentionCandidates(PEOPLE, "ай").map((item) => item.membershipId), ["a", "b"]);
  assert.deepEqual(mentionCandidates(PEOPLE, "эск").map((item) => item.membershipId), ["c"], "the surname matches too");
  assert.deepEqual(mentionCandidates(PEOPLE, "").map((item) => item.membershipId), ["a", "b", "c"]);
  assert.deepEqual(mentionCandidates(PEOPLE, "нет такого"), []);
  const many = Array.from({ length: 30 }, (_, index) => person(String(index), `Имя ${index}`));
  assert.equal(mentionCandidates(many, "").length, TEAM_CHAT_MENTION_MENU_LIMIT);
});

test("a pick replaces «@query» with the short name and puts the caret after it", () => {
  const value = "Привет @ай как дела";
  const trigger = findMentionTrigger(value, 10);
  const next = insertMention(value, trigger, B, PEOPLE);
  assert.equal(next.value, "Привет @Айдай П. как дела", "the existing space is reused");
  assert.equal(next.value.slice(0, next.caret), "Привет @Айдай П. ");
  const atEnd = insertMention("@са", findMentionTrigger("@са", 3), C, PEOPLE);
  assert.deepEqual(atEnd, { value: "@Санжар Э. ", caret: 11 });
  const beforeLine = insertMention("@са\nдальше", findMentionTrigger("@са\nдальше", 3), C, PEOPLE);
  assert.equal(beforeLine.value, "@Санжар Э.\nдальше");
  assert.equal(beforeLine.value.slice(0, beforeLine.caret), "@Санжар Э.");
});

test("erasing the name from the text removes that mention only", () => {
  const token = mentionToken(B, PEOPLE);
  const text = `${token} посмотри`;
  const sync = (mentions, next, previous = text, erased = []) => syncMentions(mentions, erased, PEOPLE, previous, next);
  assert.deepEqual(sync(["b", "c"], "посмотри").mentions, ["c"], "«c» was ticked without a name in the text");
  const same = ["b"];
  assert.equal(sync(same, `${text}!`).mentions, same, "the name is still there");
  assert.deepEqual(sync(["b"], "@Айдай П.ов").mentions, [], "a longer word is not the same name");
  assert.deepEqual(sync(["b"], "совсем без", "без имени").mentions, ["b"]);
  assert.deepEqual(sync(["unknown"], "").mentions, ["unknown"], "a person outside the list is left alone");
});

test("a name cut out and pasted back is a mention again", () => {
  const text = "@Айдай П. посмотри";
  const cut = syncMentions(["b"], [], PEOPLE, text, "посмотри");
  assert.deepEqual(cut, { mentions: [], erased: ["b"] });
  const pasted = syncMentions(cut.mentions, cut.erased, PEOPLE, "посмотри", "посмотри, @Айдай П. ");
  assert.deepEqual(pasted, { mentions: ["b"], erased: [] });
  assert.deepEqual(syncMentions([], [], PEOPLE, "", "@Санжар Э. "), { mentions: [], erased: [] }, "a name typed by hand alone notifies nobody");
});

test("two people with one short name are written in full, so each keeps their own mention", () => {
  const twin = person("d", "Айдай Петрова");
  const people = [...PEOPLE, twin];
  assert.equal(mentionToken(B, people), "@Айдай Примерова");
  assert.equal(mentionToken(twin, people), "@Айдай Петрова");
  assert.equal(mentionToken(C, people), "@Санжар Э.");
  const text = "@Айдай Примерова и @Айдай Петрова";
  assert.deepEqual(syncMentions(["b", "d"], [], people, text, "@Айдай Петрова"), { mentions: ["d"], erased: ["b"] });
});

test("a one-word name is not found inside a colleague's longer name", () => {
  const single = person("e", "Санжар");
  const people = [...PEOPLE, single];
  const erased = syncMentions(["e"], [], people, "@Санжар ", "");
  assert.deepEqual(erased, { mentions: [], erased: ["e"] });
  assert.deepEqual(syncMentions(erased.mentions, erased.erased, people, "", "@Санжар Э. ").mentions, []);
});
