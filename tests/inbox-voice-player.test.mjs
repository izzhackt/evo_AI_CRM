// Плеер голосовых в чате «WhatsApp»: время, круг скоростей, запоминание скорости на вкладку (с отказом хранилища).
import assert from "node:assert/strict";
import test from "node:test";

import { formatClock, nextSpeed, parseSpeed, readStoredSpeed, speedLabel, storeSpeed } from "../src/lib/v3/inbox-voice-player.ts";

test("время: минуты и секунды, часы только когда они есть, мусор — ноль", () => {
  assert.equal(formatClock(12.9), "0:12");
  assert.equal(formatClock(47), "0:47");
  assert.equal(formatClock(725), "12:05");
  assert.equal(formatClock(3723), "1:02:03");
  for (const bad of [NaN, Infinity, -5, 0]) assert.equal(formatClock(bad), "0:00");
});

test("скорость идёт по кругу 1× → 1,5× → 2× → 1×, подпись с запятой", () => {
  assert.equal(nextSpeed(1), 1.5);
  assert.equal(nextSpeed(1.5), 2);
  assert.equal(nextSpeed(2), 1);
  assert.equal(nextSpeed(3), 1);
  assert.deepEqual([1, 1.5, 2].map(speedLabel), ["1×", "1,5×", "2×"]);
});

test("запомненная скорость: известная читается, чужая и сломанное хранилище дают 1×", () => {
  const store = new Map();
  const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => void store.set(key, value) };
  assert.equal(readStoredSpeed(storage), 1);
  storeSpeed(2, storage);
  assert.equal(readStoredSpeed(storage), 2);
  assert.equal(parseSpeed("7"), 1);
  const broken = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } };
  assert.equal(readStoredSpeed(broken), 1);
  assert.doesNotThrow(() => storeSpeed(1.5, broken));
  assert.equal(readStoredSpeed(null), 1);
});
