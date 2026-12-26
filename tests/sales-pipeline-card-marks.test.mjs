// «Воронка продаж», 26.12.2026: значок источника у лида и постоянная точка цвета у ответственного (просьба владельца).
import assert from "node:assert/strict";
import test from "node:test";

import { leadSourceMark } from "../src/components/staff/pipeline-next/lead-source-mark.ts";
import { OWNER_TONE_COUNT, ownerTone, ownerToneOrder } from "../src/components/staff/pipeline-next/owner-tone.ts";

test("лид из WhatsApp, Instagram, звонка и сайта получает значок с подписью источника", () => {
  assert.deepEqual(leadSourceMark("whatsapp"), { glyph: "whatsapp", label: "Источник: WhatsApp" });
  assert.equal(leadSourceMark("whatsapp_manual")?.glyph, "whatsapp");
  assert.deepEqual(leadSourceMark("instagram"), { glyph: "instagram", label: "Источник: Instagram Direct" });
  assert.equal(leadSourceMark("phone_call")?.glyph, "phone");
  assert.equal(leadSourceMark("website")?.glyph, "website");
});

test("неизвестный и ничего не говорящий источник значка не получает", () => {
  for (const key of ["other", "admissions_direct", "sales_report", "no_such_source", null, undefined, ""]) {
    assert.equal(leadSourceMark(key), null, String(key));
  }
});

test("у разных ответственных разные цвета, у одного — один и тот же при любом порядке", () => {
  const ids = ["c-3", "a-1", "b-2", "e-5", "d-4", "g-7", "f-6", "h-8"];
  const order = ownerToneOrder(ids);
  const tones = ids.map((id) => ownerTone(id, order));
  assert.equal(new Set(tones).size, OWNER_TONE_COUNT);
  assert.equal(ownerTone("a-1", ownerToneOrder([...ids].reverse())), ownerTone("a-1", order));
  assert.equal(ownerToneOrder(["a-1", "a-1", "b-2"]).size, 2);
});

test("ответственный вне списка получает постоянный цвет, без ответственного точки нет", () => {
  const empty = ownerToneOrder([]);
  const tone = ownerTone("zz-unknown", empty);
  assert.ok(tone >= 1 && tone <= OWNER_TONE_COUNT);
  assert.equal(ownerTone("zz-unknown", empty), tone);
  assert.equal(ownerTone(null, empty), null);
});
