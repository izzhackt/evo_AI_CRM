import assert from "node:assert/strict";
import test from "node:test";

import { peersFromPresence, presenceLine, TYPING_FRESH_MS, VIEWING_FRESH_MS } from "../src/lib/v3/inbox-presence.ts";

const NOW = 1_800_000_000_000;
const entry = (membershipId, shortName, state, ageMs = 0) => ({
  membershipId, shortName, fullName: `${shortName} (полное имя)`, state, at: NOW - ageMs,
});
const channel = (...entries) => Object.fromEntries(entries.map((item, index) => [`key-${index}`, [item]]));

test("себя в списке нет, даже если открыто несколько вкладок", () => {
  const state = { me: [entry("m-me", "Я Т.", "typing"), entry("m-me", "Я Т.", "viewing")], other: [entry("m-1", "Айкуль С.", "viewing")] };
  const peers = peersFromPresence(state, "m-me", NOW);
  assert.deepEqual(peers.map((peer) => peer.membershipId), ["m-1"]);
});

test("«печатает» сильнее «смотрит» у одного человека в двух вкладках", () => {
  const state = { a: [entry("m-1", "Айкуль С.", "viewing")], b: [entry("m-1", "Айкуль С.", "typing")] };
  const peers = peersFromPresence(state, "m-me", NOW);
  assert.equal(peers.length, 1);
  assert.equal(peers[0].state, "typing");
});

test("печатающие идут первыми, остальные по алфавиту", () => {
  const peers = peersFromPresence(channel(entry("m-3", "Нурлан Т.", "viewing"), entry("m-2", "Бермет К.", "viewing"), entry("m-1", "Яна П.", "typing")), "m-me", NOW);
  assert.deepEqual(peers.map((peer) => peer.shortName), ["Яна П.", "Бермет К.", "Нурлан Т."]);
});

test("давно не обновлённое «печатает» считается «смотрит», а совсем старая запись пропадает", () => {
  const staleTyping = entry("m-1", "Айкуль С.", "typing", TYPING_FRESH_MS + 1);
  const gone = entry("m-2", "Бермет К.", "viewing", VIEWING_FRESH_MS + 1);
  const peers = peersFromPresence(channel(staleTyping, gone), "m-me", NOW);
  assert.deepEqual(peers.map((peer) => [peer.shortName, peer.state]), [["Айкуль С.", "viewing"]]);
});

test("кривые записи от других клиентов игнорируются, а не ломают шапку", () => {
  const state = { x: [null, 5, {}, { membershipId: "m-1", shortName: " ", state: "viewing" }, { membershipId: "m-2", shortName: "Айкуль С.", state: "dancing" }, { membershipId: "m-3", shortName: "Яна П.", state: "viewing", at: NOW }] };
  assert.deepEqual(peersFromPresence(state, "m-me", NOW).map((peer) => peer.membershipId), ["m-3"]);
});

test("слова шапки: один, один печатает, несколько; пусто — нет строки", () => {
  assert.equal(presenceLine([]), null);
  const aikul = { membershipId: "m-1", shortName: "Айкуль С.", fullName: "Айкуль Сыдыкова", state: "viewing" };
  const nurlan = { membershipId: "m-2", shortName: "Нурлан Т.", fullName: "Нурлан Тестов", state: "viewing" };
  assert.deepEqual(presenceLine([aikul]), { text: "Айкуль С. смотрит", typing: false, title: "Айкуль Сыдыкова" });
  assert.deepEqual(presenceLine([{ ...aikul, state: "typing" }]), { text: "Айкуль С. печатает…", typing: true, title: "Айкуль Сыдыкова" });
  assert.equal(presenceLine([aikul, nurlan]).text, "Айкуль С. и ещё 1 смотрят");
  assert.equal(presenceLine([{ ...aikul, state: "typing" }, { ...nurlan, state: "typing" }]).text, "Айкуль С. и ещё 1 печатают…");
  const mixed = presenceLine([{ ...aikul, state: "typing" }, nurlan]);
  assert.equal(mixed.typing, true);
  assert.match(mixed.text, /^Айкуль С\. печатает…/u);
  assert.equal(mixed.title, "Айкуль Сыдыкова, Нурлан Тестов");
});
