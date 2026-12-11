import assert from "node:assert/strict";
import test from "node:test";

import {
  applyPresenceEvent, peersFromEntries, presenceLine, PRESENCE_EXPIRY_MS, readPresenceEvent, TYPING_STALE_MS,
} from "../src/lib/v3/inbox-presence.ts";

const NOW = 1_800_000_000_000;
const event = (membershipId, shortName, state) => ({ membershipId, shortName, fullName: `${shortName} (полное имя)`, state });
const feed = (items) => items.reduce((entries, [item, at]) => applyPresenceEvent(entries, item, at), {});

test("себя в списке нет, даже если сервер вернул мою же запись", () => {
  const entries = feed([[event("m-me", "Я Т.", "typing"), NOW], [event("m-1", "Айкуль С.", "viewing"), NOW]]);
  assert.deepEqual(peersFromEntries(entries, "m-me", NOW).map((peer) => peer.membershipId), ["m-1"]);
});

test("«печатает» сильнее «смотрит»: печатающие первыми, остальные по алфавиту", () => {
  const entries = feed([
    [event("m-3", "Нурлан Т.", "viewing"), NOW], [event("m-2", "Бермет К.", "viewing"), NOW], [event("m-1", "Яна П.", "typing"), NOW],
  ]);
  assert.deepEqual(peersFromEntries(entries, "m-me", NOW).map((peer) => peer.shortName), ["Яна П.", "Бермет К.", "Нурлан Т."]);
});

test("давнее «печатает» без новых сигналов становится «смотрит», пока человек подтверждает присутствие", () => {
  let entries = feed([[event("m-1", "Айкуль С.", "typing"), NOW]]);
  assert.equal(peersFromEntries(entries, "m-me", NOW + TYPING_STALE_MS).at(0).state, "typing");
  entries = applyPresenceEvent(entries, event("m-1", "Айкуль С.", "typing"), NOW);
  const later = NOW + TYPING_STALE_MS + 1;
  assert.equal(peersFromEntries(entries, "m-me", later).at(0).state, "viewing");
  // Подтверждение «смотрит» не возвращает «печатает» и продлевает присутствие.
  entries = applyPresenceEvent(entries, event("m-1", "Айкуль С.", "viewing"), later);
  assert.equal(peersFromEntries(entries, "m-me", later).at(0).state, "viewing");
});

test("без сигнала дольше срока человек пропадает, свежий сигнал его возвращает", () => {
  const entries = feed([[event("m-1", "Айкуль С.", "viewing"), NOW]]);
  assert.equal(peersFromEntries(entries, "m-me", NOW + PRESENCE_EXPIRY_MS).length, 1);
  assert.equal(peersFromEntries(entries, "m-me", NOW + PRESENCE_EXPIRY_MS + 1).length, 0);
  const renewed = applyPresenceEvent(entries, event("m-1", "Айкуль С.", "viewing"), NOW + 20_000);
  assert.equal(peersFromEntries(renewed, "m-me", NOW + 40_000).length, 1);
});

test("«ушёл» убирает человека сразу и не ломает пустой список", () => {
  const entries = feed([[event("m-1", "Айкуль С.", "typing"), NOW]]);
  const gone = applyPresenceEvent(entries, event("m-1", "Айкуль С.", "left"), NOW + 1);
  assert.deepEqual(peersFromEntries(gone, "m-me", NOW + 1), []);
  const empty = {};
  assert.equal(applyPresenceEvent(empty, event("m-9", "Кто-то", "left"), NOW), empty);
});

test("кривые сообщения канала игнорируются, а не ломают шапку", () => {
  for (const bad of [null, 5, {}, { membershipId: "m-1", shortName: " ", state: "viewing" }, { membershipId: "m-2", shortName: "Айкуль С.", state: "dancing" }, { membershipId: "", shortName: "А", state: "viewing" }]) {
    assert.equal(readPresenceEvent(bad), null);
  }
  assert.deepEqual(readPresenceEvent({ membershipId: "m-3", shortName: "Яна П.", state: "left", extra: "x" }), { membershipId: "m-3", shortName: "Яна П.", fullName: "Яна П.", state: "left" });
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
