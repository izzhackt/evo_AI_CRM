import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { selectCscaHomeCard, nearestCscaSession } from "../src/lib/portal/csca-home-card.ts";
import { cscaDayLabel, parseCscaHome } from "../src/lib/portal/csca.ts";
import { PORTAL_DICTIONARIES } from "../src/lib/portal/i18n.ts";
import { bishkekDay, sessionLabels, sessionRegistration } from "../src/components/portal/csca/session-labels.ts";

// Календарь сессий CSCA на настоящих данных: docs/design/portal/content/csca/sessions.json
// (сверка с csca.cn 31.12.2026, миграция 513) проходит через те же функции, что читает
// экран: разбор ответа `learning_track_home_v1`, «ближайшая сессия», подписи окна
// регистрации. Сервер отдаёт сессии, которые ещё не закончились по Бишкеку
// (`exam_to >= today`), и время `serverNow`; тест строит ответ так же и двигает часы
// через закрытие окна 06.01.2027 и конец каждой сессии. Ту же логику считает приложение
// (mobile/).
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const calendar = JSON.parse(read("docs/design/portal/content/csca/sessions.json"));
const fixture = JSON.parse(read("tests/fixtures/portal-csca/track-home.json"));
const ru = PORTAL_DICTIONARIES.csca.ru;
const ky = PORTAL_DICTIONARIES.csca.ky;

/** Метка времени так, как её отдаёт Postgres в jsonb: UTC с `+00:00`. */
const utc = (value) => (value === null ? null : new Date(value).toISOString().replace(".000Z", "+00:00"));

/** Главная трека в момент `serverNow`: сессии, что ещё не закончились (день Бишкека), как RPC. */
function homeAt(serverNow, targetSessionKey = null) {
  const today = bishkekDay(serverNow);
  const sessions = calendar.sessions
    .filter((session) => session.exam_to >= today)
    .map((session) => ({
      sessionKey: session.session_key,
      examFrom: session.exam_from,
      examTo: session.exam_to,
      registrationOpensAt: utc(session.registration_opens_at),
      registrationClosesAt: utc(session.registration_closes_at),
      sourceUrl: calendar.source_url,
      verifiedOn: calendar.verified_on,
    }));
  return parseCscaHome({ ...structuredClone(fixture), serverNow, today, sessions, targetSessionKey });
}

const clock = (home) => ({ serverNow: home.serverNow, today: home.today });
const labelsAt = (serverNow, locale = "ru") => {
  const home = homeAt(serverNow);
  return sessionLabels(home.sessions, locale, locale === "ru" ? ru : ky, clock(home));
};
const cardAt = (serverNow, locale = "ru") => selectCscaHomeCard({
  choice: { country: "CN" },
  home: homeAt(serverNow),
  locale,
  cscaStrings: PORTAL_DICTIONARIES.csca[locale],
  homeStrings: PORTAL_DICTIONARIES.home[locale],
});

const CLOSES = "2027-01-06T15:59:00+00:00";

test("only the published registration window is in the calendar, and the screen says when it was checked", () => {
  const windows = calendar.sessions.filter((session) => session.registration_opens_at !== null);
  assert.deepEqual(windows.map((session) => [session.session_key, session.registration_opens_at, session.registration_closes_at]),
    [["2027-01", "2026-12-30T15:00:00+08:00", "2027-01-06T23:59:00+08:00"]]);
  const home = homeAt("2026-12-31T06:00:00+00:00");
  assert.equal(home.sessions.length, 4);
  assert.match(cscaDayLabel(home.sessions.map((session) => session.verifiedOn).sort().at(-1), "ru", true), /^31 декабря 2026/u);
});

test("January registration is open now, with the closing time in Bishkek, days left and a link", () => {
  const home = homeAt("2026-12-31T06:00:00+00:00");
  assert.deepEqual(sessionRegistration(home.sessions[0], home.serverNow, home.today), { state: "open", closesAt: CLOSES, daysLeft: 6 });
  const open = labelsAt("2026-12-31T06:00:00+00:00")["2027-01"];
  assert.equal(open.dates, "23 и 24 января 2027 г.");
  assert.match(open.registration, /6 января\D*21:59/u);
  assert.match(open.closesIn, /6/u);
  assert.equal(open.registerUrl, "https://csca.cn");
  assert.match(labelsAt("2026-12-31T06:00:00+00:00", "ky")["2027-01"].registration, /6-январь\D*21:59/u);
  assert.match(cardAt("2026-12-31T06:00:00+00:00").session.registration, /6/u);
});

test("the window closes on 6 January at 21:59 Bishkek, and the session itself stays until the exam ends", () => {
  const lastDay = labelsAt("2027-01-06T06:00:00+00:00")["2027-01"];
  assert.equal(lastDay.closesIn, ru.sessionClosesToday);
  assert.equal(labelsAt(CLOSES)["2027-01"].registerUrl, "https://csca.cn", "the closing minute is still open");

  const after = "2027-01-06T15:59:01+00:00";
  const closed = labelsAt(after)["2027-01"];
  assert.deepEqual(sessionRegistration(homeAt(after).sessions[0], after, "2027-01-06"), { state: "closed", closesAt: CLOSES });
  assert.equal(closed.closesIn, null);
  assert.equal(closed.registerUrl, null, "no link to register after the close");
  assert.match(closed.registration, /6 января\D*21:59/u);
  assert.equal(cardAt(after).session.registration, null);
  assert.equal(nearestCscaSession(homeAt(after).sessions, homeAt(after).today).sessionKey, "2027-01");
});

test("later sessions show an unpublished window until csca.cn opens it", () => {
  for (const locale of ["ru", "ky"]) {
    const labels = labelsAt("2026-12-31T06:00:00+00:00", locale);
    for (const key of ["2027-03", "2027-04", "2027-06"]) {
      assert.equal(labels[key].registration, (locale === "ru" ? ru : ky).sessionRegistrationPending, key);
      assert.equal(labels[key].closesIn, null, key);
      assert.equal(labels[key].registerUrl, null, key);
    }
  }
});

test("a session leaves the list when its last exam day ends in Bishkek, and the next one becomes the nearest", () => {
  assert.equal(nearestCscaSession(homeAt("2027-01-24T17:59:00+00:00").sessions, "2027-01-24").sessionKey, "2027-01");
  const next = homeAt("2027-01-24T18:00:00+00:00");
  assert.equal(next.today, "2027-01-25");
  assert.deepEqual(next.sessions.map((session) => session.sessionKey), ["2027-03", "2027-04", "2027-06"]);
  assert.equal(nearestCscaSession(next.sessions, next.today).sessionKey, "2027-03");
  assert.equal(cardAt("2027-01-24T18:00:00+00:00").session.registration, null, "the window of 03.2027 is not published");

  // After the last session of the calendar there is no nearest one and the card keeps title and action.
  const done = cardAt("2027-06-27T18:00:00+00:00");
  assert.equal(done.session, null);
  assert.ok(done.title && done.action);
});

test("a Student's saved target that has passed is ignored by the screen, not an error", () => {
  const home = homeAt("2026-12-31T06:00:00+00:00", "2026-12");
  assert.equal(home.targetSessionKey, "2026-12");
  // SessionPicker and the app highlight a target only when the session is still listed.
  assert.ok(!home.sessions.some((session) => session.sessionKey === home.targetSessionKey));
  assert.equal(nearestCscaSession(home.sessions, home.today).sessionKey, "2027-01", "the nearest session does not depend on the target");
});
