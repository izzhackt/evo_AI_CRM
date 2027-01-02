import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { parseStudentCountryChoice } from "../src/lib/portal/country-choice.ts";
import { COUNTRY_TIMELINES } from "../src/lib/portal/country-timeline.ts";
import {
  CSCA_HOME_COUNTRY,
  CSCA_HOME_HREF,
  CSCA_SESSIONS_HREF,
  cscaAvailableFor,
  cscaHomeDates,
  nearestCscaSession,
  selectCscaHomeCard,
} from "../src/lib/portal/csca-home-card.ts";
import { parseCscaHome } from "../src/lib/portal/csca.ts";
import { upcomingHomeDates } from "../src/lib/portal/home-dates.ts";
import { PORTAL_DICTIONARIES } from "../src/lib/portal/i18n.ts";
import { STUDY_COUNTRY_CODES } from "../src/lib/study-countries.ts";

// Карточка CSCA на «Главной» (Q16, 18.10.2026; 31.12.2026 ведёт учиться): видна только при выбранном Китае, что дальше,
// сколько тем пройдено, ближайшая сессия и одна кнопка на этот шаг, без плашки ошибки.
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const fixture = (name) => JSON.parse(read(`tests/fixtures/portal-csca/${name}.json`));
const strings = (locale) => ({
  cscaStrings: PORTAL_DICTIONARIES.csca[locale],
  homeStrings: PORTAL_DICTIONARIES.home[locale],
});

/** Ответ `student_country_choice_v1` в форме сервера → разобранный выбор веба. */
const choice = (country, source = "saved") => parseStudentCountryChoice({
  country,
  source,
  savedAt: source === "saved" ? "2026-10-18T05:00:00+00:00" : null,
});

// Главная трека на 16.10.2026: сессия 2026-11 с окном регистрации до 21.10.
const home = (edit = (value) => value) => parseCscaHome(edit(fixture("track-home")));
const card = (inputChoice, inputHome, locale = "ru") => selectCscaHomeCard({
  choice: inputChoice,
  home: inputHome,
  locale,
  ...strings(locale),
});

test("only China shows the card, whether the choice is saved or the default", () => {
  assert.equal(CSCA_HOME_COUNTRY, "CN");
  assert.ok(STUDY_COUNTRY_CODES.includes(CSCA_HOME_COUNTRY));
  assert.equal(COUNTRY_TIMELINES.cn.country, CSCA_HOME_COUNTRY, "the card follows the same choice as the China path");
  // Сохранённый выбор, вывод из анкеты и из дела одинаково дают карточку.
  for (const source of ["saved", "application", "case"]) {
    assert.equal(cscaAvailableFor(choice("CN", source)), true, `CN ${source}`);
  }
  // Остальные пять стран, «Пока не решил» и отсутствие выбора карточки не дают.
  for (const country of STUDY_COUNTRY_CODES.filter((code) => code !== "CN")) {
    for (const source of ["saved", "application", "case"]) {
      assert.equal(cscaAvailableFor(choice(country, source)), false, `${country} ${source}`);
    }
  }
  assert.equal(cscaAvailableFor(choice("UNDECIDED")), false, "«Пока не решил»");
  assert.equal(cscaAvailableFor(choice(null, "none")), false, "нет выбора");
  assert.equal(cscaAvailableFor(null), false, "выбор не прочитался");
  // Код сравнивается точно: не регистр и не пробелы.
  assert.equal(cscaAvailableFor({ country: "cn" }), false);
  assert.equal(cscaAvailableFor({ country: " CN" }), false);
});

test("the card is hidden for every other choice, and without CSCA data it is hidden, not an error", () => {
  const data = home();
  for (const hidden of [choice("IT"), choice("MY", "application"), choice("UNDECIDED"), choice(null, "none"), null]) {
    assert.equal(card(hidden, data), null, JSON.stringify(hidden));
  }
  // Китай, но данные CSCA не загрузились (или их не читали): скрыта, ошибки нет.
  assert.equal(card(choice("CN"), null), null);
  assert.equal(card(choice("CN", "case"), null, "ky"), null);
});

test("China shows the next step, the progress, the nearest session and one button to that step", () => {
  const data = home();
  const view = card(choice("CN"), data);
  assert.ok(view);
  assert.equal(view.title, "CSCA");
  // Тот же шаг, что у кнопки «Продолжить» в разделе «CSCA».
  const lesson = data.lessons.find((item) => item.lessonId === data.nextStep.lessonId);
  assert.equal(view.next, `Урок дня: ${lesson.metadata.title_ru}`);
  assert.deepEqual(view.progress, { label: `Пройдено тем: 1 из ${data.topics.length}`, done: 1, total: data.topics.length });
  assert.equal(view.action, "Продолжить");
  assert.deepEqual(view.target, { kind: "lesson", lessonId: lesson.lessonId });
  assert.equal(view.href, `/portal/csca/math/lesson/${lesson.lessonId}`);
  assert.match(view.session.line, /^Ближайшая сессия: 14 и 15 ноября 2026 г\.$/u);
  // 16.10 → окно закрывается 21.10 по Бишкеку: пять дней, формы числа как в разделе.
  assert.equal(view.session.registration, "Регистрация закрывается через 5 дней");
  assert.equal(Object.isFrozen(view), true);
});

test("a new student is sent to the diagnostic with «Начать»; without a published program the card leads to the section", () => {
  const fresh = card(choice("CN"), home((value) => {
    for (const lessonRow of value.lessons) Object.assign(lessonRow, { completed: false, draftAttemptId: null });
    for (const topic of value.topics) Object.assign(topic, { lessonCompleted: false, state: "not_started" });
    for (const item of value.tests) Object.assign(item, { draft: null, lastResult: null });
    value.review = { dueCount: 0, nextDueOn: null, activeCount: 0 };
    const diagnostic = value.tests.find((item) => item.kind === "diagnostic");
    value.nextStep = { kind: "test", formId: diagnostic.formId, formKey: diagnostic.formKey };
    return value;
  }));
  assert.equal(fresh.next, "Сначала: Диагностика");
  assert.equal(fresh.action, "Начать");
  assert.match(fresh.href, /^\/portal\/csca\/math\/test\//u);

  const empty = card(choice("CN"), home((value) => ({ ...value, modules: [], topics: [], lessons: [], tests: [], review: { dueCount: 0, nextDueOn: null, activeCount: 0 }, nextStep: null })));
  assert.equal(empty.next, PORTAL_DICTIONARIES.csca.ru.emptyTitle);
  assert.equal(empty.progress, null);
  assert.equal(empty.action, "К подготовке");
  assert.equal(empty.target, null);
  assert.equal(empty.href, CSCA_HOME_HREF);
});

test("the Kyrgyz card carries the same parts in Kyrgyz", () => {
  const data = home();
  const view = card(choice("CN"), data, "ky");
  assert.ok(view);
  assert.equal(view.title, "CSCA");
  const lesson = data.lessons.find((item) => item.lessonId === data.nextStep.lessonId);
  assert.equal(view.next, `Күндүн сабагы: ${lesson.metadata.title_ky}`);
  assert.equal(view.action, PORTAL_DICTIONARIES.csca.ky.continue);
  assert.match(view.session.line, /^Жакынкы сессия: /u);
  assert.equal(view.session.registration, "Каттоо 5 күндөн кийин жабылат");
});

test("the registration line appears only for an open window of 60 days or less", () => {
  const withSession = (edit) => home((value) => {
    edit(value.sessions[0], value);
    return value;
  });
  // Окно закрывается сегодня.
  const today = card(choice("CN"), withSession((session, value) => {
    value.serverNow = "2026-10-21T10:00:00+00:00";
    value.today = "2026-10-21";
    return session;
  }));
  assert.equal(today.session.registration, "Регистрация закрывается сегодня");
  // Окно ещё не открылось, закрыто или не опубликовано: только даты сессии.
  const upcoming = card(choice("CN"), withSession((session) => {
    session.registrationOpensAt = "2026-10-20T07:00:00+00:00";
  }));
  assert.equal(upcoming.session.registration, null);
  const closed = card(choice("CN"), withSession((session, value) => {
    value.serverNow = "2026-10-22T10:00:00+00:00";
    value.today = "2026-10-22";
    return session;
  }));
  assert.equal(closed.session.registration, null, "registration closed");
  assert.match(closed.session.line, /14 и 15 ноября 2026 г\.$/u);
  const unpublished = card(choice("CN"), withSession((session) => {
    session.registrationOpensAt = null;
    session.registrationClosesAt = null;
  }));
  assert.equal(unpublished.session.registration, null);
  // Больше 60 дней до закрытия: срок не обещаем.
  const far = card(choice("CN"), withSession((session) => {
    session.registrationClosesAt = "2027-01-30T15:59:00+00:00";
  }));
  assert.equal(far.session.registration, null);
});

test("the nearest session skips finished ones and the card survives having none", () => {
  const sessions = home().sessions;
  assert.deepEqual(sessions.map((session) => session.sessionKey), ["2026-11", "2026-12", "2027-01", "2027-03", "2027-04", "2027-06"]);
  assert.equal(nearestCscaSession(sessions, "2026-10-16").sessionKey, "2026-11");
  // Последний день экзамена ещё идёт: сессия остаётся ближайшей.
  assert.equal(nearestCscaSession(sessions, "2026-11-15").sessionKey, "2026-11");
  assert.equal(nearestCscaSession(sessions, "2026-11-16").sessionKey, "2026-12");
  // Порядок ответа сервера не важен: по дате начала.
  assert.equal(nearestCscaSession([...sessions].reverse(), "2026-12-21").sessionKey, "2027-01");
  assert.equal(nearestCscaSession(sessions, "2027-06-28"), null);
  assert.equal(nearestCscaSession([], "2026-10-16"), null);

  const later = card(choice("CN"), home((value) => ({ ...value, serverNow: "2026-11-20T10:00:00+00:00", today: "2026-11-20" })));
  assert.match(later.session.line, /^Ближайшая сессия: 19 и 20 декабря 2026 г\.$/u);
  const none = card(choice("CN"), home((value) => ({ ...value, serverNow: "2027-07-01T10:00:00+00:00", today: "2027-07-01" })));
  assert.ok(none, "no upcoming session: title, next step and button stay");
  assert.equal(none.session, null);
  assert.equal(none.action, "Продолжить");
  const empty = card(choice("CN"), home((value) => ({ ...value, sessions: [] })));
  assert.equal(empty.session, null);
  assert.equal(empty.action, "Продолжить");
});

test("«Ближайшие даты» get the official CSCA dates: last registration day and first exam day, China only", () => {
  const ru = PORTAL_DICTIONARIES.home.ru;
  const dates = cscaHomeDates({ choice: choice("CN"), home: home(), homeStrings: ru });
  // 2026-11: регистрация до 21.10 15:59 UTC — в Бишкеке это ещё 21.10; у сессии без окна регистрации — только экзамен.
  assert.deepEqual(dates.slice(0, 3), [
    { day: "2026-10-21", title: "CSCA: регистрация закрывается", href: CSCA_SESSIONS_HREF },
    { day: "2026-11-14", title: "CSCA: экзамен", href: CSCA_SESSIONS_HREF },
    { day: "2026-12-19", title: "CSCA: экзамен", href: CSCA_SESSIONS_HREF },
  ]);
  // Окно и предел «Ближайших дат» те же: на 16.10 видны регистрация и ноябрьский экзамен, декабрь за 60 днями.
  assert.deepEqual(upcomingHomeDates(dates, "2026-10-16").map((item) => item.day), ["2026-10-21", "2026-11-14"]);
  // Окно закрылось в 21:59 по Бишкеку — до полуночи того же дня строки «регистрация закрывается» уже нет.
  const closed = cscaHomeDates({ choice: choice("CN"), home: home((value) => ({ ...value, serverNow: "2026-10-21T16:30:00+00:00", today: "2026-10-21" })), homeStrings: ru });
  assert.equal(closed[0].day, "2026-11-14");
  assert.equal(closed.filter((item) => item.title === ru.cscaDateRegistration).length, 0);
  // Закончившаяся сессия не попадает; прошедший срок регистрации отсекает окно «Ближайших дат».
  const later = cscaHomeDates({ choice: choice("CN"), home: home((value) => ({ ...value, today: "2026-11-16" })), homeStrings: ru });
  assert.equal(later[0].day, "2026-12-19");
  assert.deepEqual(upcomingHomeDates(dates, "2026-10-22").map((item) => item.day), ["2026-11-14", "2026-12-19"]);
  // Не Китай, нет выбора или CSCA не прочитался — дат нет, как нет и карточки.
  assert.deepEqual(cscaHomeDates({ choice: choice("MY"), home: home(), homeStrings: ru }), []);
  assert.deepEqual(cscaHomeDates({ choice: null, home: home(), homeStrings: ru }), []);
  assert.deepEqual(cscaHomeDates({ choice: choice("CN"), home: null, homeStrings: ru }), []);
  for (const locale of ["ru", "ky"]) {
    for (const key of ["cscaDateRegistration", "cscaDateExam"]) {
      assert.match(PORTAL_DICTIONARIES.home[locale][key], /^CSCA: \S/u, `${locale} ${key}`);
    }
  }
  assert.equal(cscaHomeDates({ choice: choice("CN"), home: home(), homeStrings: PORTAL_DICTIONARIES.home.ky })[0].title, "CSCA: каттоо жабылат");
});

// Настоящие компоненты «Главной» в отдельном процессе без react-server (как в portal-country-timeline-ui).
let surfaces;
const standBody = (name) => {
  surfaces ??= JSON.parse(execFileSync(process.execPath, [new URL("./e2e/portal-static-render.cjs", import.meta.url).pathname], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }));
  const html = surfaces.find((surface) => surface.name === name)?.html ?? "";
  assert.ok(html, `${name}: the surface is on the stand`);
  return html.slice(html.indexOf("<body>"));
};
const cscaCardOf = (html) => html.match(/<article class="pt-home-card pt-home-csca">[\s\S]*?<\/article>/u)?.[0] ?? "";

test("on «Главная» the card is once, above the dates, with one button: red before the contract, quiet after it", () => {
  for (const [name, buttonClass] of [["home-approved", "pt-btn"], ["home-assisted", "pt-btn-ghost"]]) {
    const html = standBody(name);
    assert.equal(html.split('id="home-csca"').length - 1, 1, `${name}: one card`);
    assert.ok(html.indexOf('data-slot="csca"') < html.indexOf('data-slot="dates"'), `${name}: above the dates`);
    const found = cscaCardOf(html);
    const links = [...found.matchAll(/<a\b[^>]*>/gu)].map((match) => match[0]);
    assert.equal(links.length, 1, `${name}: one link`);
    assert.match(links[0], new RegExp(`class="${buttonClass}"`, "u"), name);
    assert.match(links[0], /href="\/portal\/csca\/math\/lesson\//u, `${name}: straight to the next lesson`);
    assert.doesNotMatch(found, /role="alert"|aria-live/u, name);
  }
});

test("home strings exist in RU and KY, without dashes", () => {
  for (const locale of ["ru", "ky"]) {
    const dictionary = PORTAL_DICTIONARIES.home[locale];
    for (const key of ["cscaSession", "cscaRegistration", "cscaAction"]) {
      assert.ok(dictionary[key] && dictionary[key].length > 0, `${locale} ${key}`);
      assert.doesNotMatch(dictionary[key], /[\u2012-\u2015\u2212]/u, `${locale} ${key}`);
    }
    assert.match(dictionary.cscaSession, /\{dates\}/u);
    assert.match(dictionary.cscaRegistration, /\{closes\}/u);
    // Слово «Подготовка» не входит в название раздела (план v2 §9.1): оно только в действии.
    assert.equal(PORTAL_DICTIONARIES.csca[locale].title, "CSCA");
  }
});
