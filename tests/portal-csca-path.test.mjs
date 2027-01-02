import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { parseCscaHome } from "../src/lib/portal/csca.ts";
import { cscaContinue, cscaContinueView, cscaExamRow, cscaPath, cscaStarted } from "../src/lib/portal/csca-path.ts";
import { PORTAL_DICTIONARIES } from "../src/lib/portal/i18n.ts";

// Путь CSCA и кнопка «Продолжить» (31.12.2026): что ученику предлагается первым и где он на пути. Ответы сервера — как в
// фикстурах приложения (настоящая форма learning_track_home_v1), данные выдуманные.
const fixture = (name, edit = (raw) => raw) =>
  parseCscaHome(edit(JSON.parse(readFileSync(new URL(`../mobile/src/test-fixtures/csca/${name}.json`, import.meta.url), "utf8"))));
const ru = PORTAL_DICTIONARIES.csca.ru;
const ky = PORTAL_DICTIONARIES.csca.ky;
const fresh = (edit) => fixture("csca_home_fresh", edit);
// Ученик, прошедший диагностику и урок; пробный тест в фикстуре идёт, поэтому для «обычного» случая черновик снят.
const after = (edit = (raw) => raw) => fixture("csca_home_after", (raw) => {
  for (const item of raw.tests) item.draft = null;
  return edit(raw);
});
const lessonByKey = (home, key) => home.lessons.find((lesson) => lesson.lessonKey === key);
const fixtureWeb = () => parseCscaHome(JSON.parse(readFileSync(new URL("./fixtures/portal-csca/track-home.json", import.meta.url), "utf8")));

test("новый ученик: сначала диагностика, «Начать», и тихая ссылка на первый урок", () => {
  const home = fresh();
  assert.equal(cscaStarted(home), false);
  const view = cscaContinueView(home, "ru", ru);
  assert.equal(view.lead, ru["path.firstLead"]);
  assert.equal(view.title, "Диагностика");
  assert.equal(view.action, ru.testStart);
  assert.equal(view.target.kind, "test");
  assert.equal(view.note, ru["nextStep.testWhy"]);
  assert.equal(view.skip.lessonId, lessonByKey(home, "csca-math-m2-exp-log-l1").lessonId, "урок с меньшим порядком в модуле 2");
});

test("начатый урок продолжается раньше, чем следующий по правилу сервера", () => {
  const home = after((raw) => {
    raw.lessons.find((lesson) => lesson.lessonKey === "csca-math-m3-line-circle-l1").draftAttemptId = "11111111-1111-4111-8111-111111111111";
    return raw;
  });
  assert.deepEqual(cscaContinue(home), { target: { kind: "lesson", lessonId: lessonByKey(home, "csca-math-m3-line-circle-l1").lessonId }, cause: "draft-lesson" });
  assert.equal(cscaContinueView(home, "ru", ru).action, ru.continue);
});

test("если среди начатых есть урок из nextStep, открывается он", () => {
  const home = after((raw) => {
    for (const key of ["csca-math-m2-derivative-l1", "csca-math-m2-exp-log-p1"]) {
      raw.lessons.find((lesson) => lesson.lessonKey === key).draftAttemptId = "11111111-1111-4111-8111-111111111111";
    }
    return raw;
  });
  assert.equal(cscaContinue(home).target.lessonId, home.nextStep.lessonId);
});

test("идущий тест на время важнее любого урока", () => {
  const home = fixture("csca_home_after");
  const running = home.tests.find((item) => item.draft);
  assert.equal(running.kind, "mock");
  assert.deepEqual(cscaContinue(home), { target: { kind: "test", formId: running.formId }, cause: "running-test" });
  const view = cscaContinueView(home, "ru", ru);
  assert.equal(view.action, ru.testResume);
  assert.equal(view.lead, ru["path.runningLead"]);
  assert.equal(view.skip, null);
});

test("обычный следующий шаг сервера: урок дня с «Продолжить»", () => {
  const home = after();
  const view = cscaContinueView(home, "ru", ru);
  assert.deepEqual(view.target, { kind: "lesson", lessonId: home.nextStep.lessonId });
  assert.equal(view.lead, ru["path.lessonLead"]);
  assert.equal(view.action, ru.continue);
  assert.equal(view.meta[0], ru["kind.practice"]);
  assert.equal(view.note, null);
});

test("уроков и повторения нет: пробный тест, а после него честное «всё пройдено» без кнопки", () => {
  const nothing = (raw) => { raw.nextStep = null; return raw; };
  const before = after(nothing);
  const mock = before.tests.find((item) => item.kind === "mock");
  assert.deepEqual(cscaContinue(before), { target: { kind: "test", formId: mock.formId }, cause: "mock" });
  const done = fixture("csca_home_after_mock", nothing);
  assert.deepEqual(cscaContinue(done), { target: null, cause: "done" });
  const view = cscaContinueView(done, "ru", ru);
  assert.equal(view.action, null);
  assert.equal(view.title, ru["nextStep.noneTitle"]);
});

test("путь: диагностика, модули по порядку, пробный тест; «вы здесь» — модуль урока", () => {
  const home = after();
  const path = cscaPath(home, "ru", ru);
  const keys = path.stages.map((stage) => (stage.kind === "test" ? stage.formKey : `module-${stage.section}`));
  assert.deepEqual(keys, ["csca-math-diagnostic-1", "module-1", "module-2", "module-3", "module-4", "csca-math-mock-1"]);
  assert.deepEqual(path.stages.map((stage) => stage.status), ["done", "todo", "current", "todo", "todo", "todo"]);
  assert.equal(path.currentLessonId, home.nextStep.lessonId);
  assert.equal(path.currentTestId, null);
  assert.equal(path.topicsDone, 1);
  assert.equal(path.topicsTotal, home.topics.length);
  // Модуль без уроков не считается пройденным и говорит об этом словами.
  assert.equal(path.stages[1].progress, ru["path.noLessons"]);
  assert.equal(path.stages[1].topics.length, 0);
  assert.ok(path.stages[1].quiet.length > 0);
});

test("у нового ученика «вы здесь» на диагностике, у повторения — на первом непройденном этапе", () => {
  const first = cscaPath(fresh(), "ru", ru);
  assert.equal(first.stages[0].status, "current");
  assert.equal(first.currentTestId, first.stages[0].formId);
  const review = cscaPath(after((raw) => { raw.nextStep = { kind: "review" }; return raw; }), "ru", ru);
  assert.equal(review.currentLessonId, null);
  assert.equal(review.stages.find((stage) => stage.status === "current").kind, "module");
  assert.equal(review.stages.find((stage) => stage.status === "current").section, 2);
});

test("диагностика прежнего варианта засчитана: этап пройден, «вы здесь» не на нём", () => {
  // Сервер засчитывает любую завершённую диагностику, а результат называет только по ключу нынешней формы.
  const home = after((raw) => {
    for (const item of raw.tests) if (item.kind === "diagnostic") item.lastResult = null;
    raw.nextStep = { kind: "review" };
    return raw;
  });
  const path = cscaPath(home, "ru", ru);
  assert.equal(path.stages[0].status, "done");
  assert.equal(path.stages.find((stage) => stage.status === "current").kind, "module");
});

test("киргизская локаль берёт киргизские названия", () => {
  const home = after();
  const lesson = home.lessons.find((item) => item.lessonId === home.nextStep.lessonId);
  assert.equal(cscaContinueView(home, "ky", ky).title, lesson.metadata.title_ky);
  assert.equal(cscaPath(home, "ky", ky).stages[2].title, home.modules[0].metadata.sections[1].title_ky);
});

test("строка «до экзамена»: дни до ближайшей сессии, в день экзамена словами, без сессий нет строки", () => {
  const home = fresh();
  const row = cscaExamRow(home, "ru", ru);
  assert.match(row.label, /29/u);
  assert.ok(row.dates.length > 0);
  const today = cscaExamRow(fresh((raw) => { raw.today = "2026-11-14"; return raw; }), "ru", ru);
  assert.equal(today.label, ru["path.examToday"]);
  assert.equal(cscaExamRow(fresh((raw) => { raw.sessions = []; return raw; }), "ru", ru), null);
});

// Настоящий веб-вид «Занятий» (стенд доступности, отдельный процесс без react-server).
let surfaces;
const screen = (name) => {
  surfaces ??= JSON.parse(execFileSync(process.execPath, [new URL("./e2e/portal-static-render.cjs", import.meta.url).pathname], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }));
  const html = surfaces.find((surface) => surface.name === name)?.html ?? "";
  assert.ok(html, `${name}: the surface is on the stand`);
  return html.slice(html.indexOf("<body>"));
};
const links = (html) => [...html.matchAll(/<a\b[^>]*>/gu)].map((match) => match[0]);
const primary = (html) => links(html).filter((link) => /class="pt-btn(?: [^"]*)?"/u.test(link));

test("экран «Занятия»: одна красная кнопка наверху, ведёт на урок дня; путь ниже, модуль урока открыт", () => {
  const html = screen("csca-lessons");
  const home = fixtureWeb();
  const buttons = primary(html);
  assert.equal(buttons.length, 1, "one primary action");
  assert.match(buttons[0], new RegExp(`href="/portal/csca/math/lesson/${home.nextStep.lessonId}"`, "u"));
  assert.ok(html.indexOf('id="cs-next"') < html.indexOf('class="cs-path"'), "the next step comes before the path");
  assert.ok(html.includes('href="/portal/csca/math/review"'), "mistakes to repeat are offered");
  assert.ok(html.includes('href="/portal/csca?view=about#cs-sessions"'), "the exam date leads to the sessions");
  // Открыт ровно один модуль — тот, где урок дня, и сам урок отмечен.
  const open = [...html.matchAll(/<details class="cs-mod" open="">[\s\S]*?<\/details>/gu)].map((match) => match[0]);
  assert.equal(open.length, 1);
  assert.match(open[0], new RegExp(`<a[^>]*data-current=""[^>]*href="/portal/csca/math/lesson/${home.nextStep.lessonId}"`, "u"));
  assert.equal([...html.matchAll(/aria-current="step"/gu)].length, 1, "one current stage");
});

test("новый ученик: красная кнопка начинает диагностику, рядом ссылка на первый урок, второй кнопки диагностики нет", () => {
  const html = screen("csca-lessons-new");
  const home = fresh();
  const diagnostic = home.tests.find((item) => item.kind === "diagnostic");
  const testLinks = links(html).filter((link) => link.includes(`href="/portal/csca/math/test/${diagnostic.formId}"`));
  assert.equal(testLinks.length, 1);
  assert.match(testLinks[0], /class="pt-btn cs-next-action"/u);
  assert.equal(primary(html).length, 1);
  assert.ok(html.includes(ru["path.skip"]), "skip straight to the first lesson");
  // Уроки с ошибками не показываются, пока их нет.
  assert.ok(!html.includes('href="/portal/csca/math/review"'));
});
