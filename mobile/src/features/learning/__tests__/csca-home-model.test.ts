// Отсчёт до экзамена для карточки «Учёбы». Путь и «Продолжить» считает общая модель веба (tests/portal-csca-path.test.mjs),
// экран проверен в csca-home-screen.test.tsx. Данные настоящих ответов learning_track_home_v1 (синтетический студент).
import { readFileSync } from "node:fs";
import path from "node:path";

import { parseCscaHome, type CscaHome } from "@web/lib/portal/csca";
import { getPortalStrings } from "@web/lib/portal/i18n";

import { dayUnit, nearestSession } from "@/features/learning/csca/home-model";

const fx = (name: string) => JSON.parse(readFileSync(path.join(__dirname, "../../../test-fixtures/csca", `${name}.json`), "utf8"));
const home = (change: (raw: Record<string, any>) => void = () => undefined): CscaHome => {
  const raw = fx("csca_home_after");
  change(raw);
  return parseCscaHome(raw);
};
const ru = getPortalStrings("csca", "ru");

it("ближайшая сессия: идущая или прошедшая не берётся, в день начала берётся, без сессий её нет", () => {
  expect(nearestSession(home())?.sessionKey).toBe("2026-11");
  expect(nearestSession(home((raw) => (raw.today = "2026-11-14")))?.sessionKey).toBe("2026-11");
  expect(nearestSession(home((raw) => (raw.today = "2026-11-15")))?.sessionKey).toBe("2026-12");
  expect(nearestSession(home((raw) => (raw.sessions = [])))).toBeNull();
});

it("слово после числа дней: день, дня, дней", () => {
  expect([1, 2, 5, 21, 22, 25].map((days) => dayUnit(days, "ru", ru))).toEqual(["день", "дня", "дней", "день", "дня", "дней"]);
});
