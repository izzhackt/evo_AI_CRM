/**
 * Путь CSCA и кнопка «Продолжить» (31.12.2026, контракт CSCA §12а): общая модель веба и приложения. Только то, что уже отдаёт
 * `learning_track_home_v1`: своих данных, записей и новых чтений нет. Модуль клиент-безопасный.
 */
import { sessionLabels } from "../../components/portal/csca/session-labels.ts";
import type { Locale } from "../i18n-data.ts";
import { cscaDayLabel, daysBetween, type CscaHome, type CscaLessonSummary, type CscaSubject, type CscaTestSummary, type CscaTopic, type CscaTopicState } from "./csca.ts";
import { formatPortalString, type PortalStrings } from "./i18n.ts";

type Strings = PortalStrings<"csca">;

/** Куда ведёт кнопка: тест на время, урок или практика, повторение ошибок. */
export type CscaTarget =
  | { kind: "test"; formId: string }
  | { kind: "lesson"; lessonId: string }
  | { kind: "review" };

export type CscaTab = "lessons" | "about";

/** Вкладка раздела из `?view=` (веб и приложение): «Занятия» по умолчанию, «Об экзамене» только по `view=about`. */
export function cscaTabFromParam(view: unknown): CscaTab {
  return view === "about" ? "about" : "lessons";
}

/** Адрес веба для шага; приложение открывает тот же шаг своими маршрутами. */
/** Даты и регистрация: сессии на вкладке «Об экзамене» (веб прокручивает к ним, приложение открывает вкладку). */
export const CSCA_SESSIONS_HREF = "/portal/csca?view=about#cs-sessions";

export function cscaTargetHref(target: CscaTarget, subject: CscaSubject = "math"): string {
  if (target.kind === "test") return `/portal/csca/${subject}/test/${target.formId}`;
  if (target.kind === "lesson") return `/portal/csca/${subject}/lesson/${target.lessonId}`;
  return `/portal/csca/${subject}/review`;
}

/** Адрес веба главной раздела на вкладке «Занятия» выбранного предмета. */
export const cscaHomeHref = (subject: CscaSubject) => `/portal/csca?subject=${subject}`;

export type CscaContinue = Readonly<{
  target: CscaTarget | null;
  cause: "running-test" | "draft-lesson" | "next" | "mock" | "done";
}>;

const pick = (locale: Locale, ru: string, ky: string) => (locale === "ky" ? ky : ru);

const sectionOf = (home: CscaHome, topicKey: string): number =>
  home.topics.find((topic) => topic.topicKey === topicKey)?.metadata.section ?? 0;

const topicOrder = (home: CscaHome, topicKey: string): number =>
  home.topics.find((topic) => topic.topicKey === topicKey)?.orderIndex ?? 0;

/** Уроки и практики в порядке программы: модуль, тема, номер внутри темы. */
export function cscaLessonsInOrder(home: CscaHome): CscaLessonSummary[] {
  return [...home.lessons].sort((a, b) =>
    sectionOf(home, a.metadata.topic_key) - sectionOf(home, b.metadata.topic_key)
    || topicOrder(home, a.metadata.topic_key) - topicOrder(home, b.metadata.topic_key)
    || a.orderIndex - b.orderIndex);
}

/** Есть ли у ученика хоть какой-то след занятий: от этого зависит «Начать» или «Продолжить». */
export function cscaStarted(home: CscaHome): boolean {
  return home.lessons.some((lesson) => lesson.completed || lesson.draftAttemptId !== null)
    || home.tests.some((test) => test.draft !== null || test.lastResult !== null)
    || home.topics.some((topic) => topic.state !== "not_started")
    || home.review.activeCount > 0;
}

/**
 * Порядок «Продолжить»: незаконченный тест на время (идут часы) → начатый урок → `nextStep` сервера (§12: диагностика, тема,
 * повторение) → пробный тест, если его ещё не проходили. Шаг, которого нет в списках ответа, пропускается.
 */
export function cscaContinue(home: CscaHome): CscaContinue {
  const running = home.tests.find((test) => test.draft !== null);
  if (running) return { target: { kind: "test", formId: running.formId }, cause: "running-test" };
  const step = home.nextStep;
  const drafts = cscaLessonsInOrder(home).filter((lesson) => lesson.draftAttemptId !== null);
  if (drafts.length > 0) {
    const suggested = step?.kind === "lesson" ? drafts.find((lesson) => lesson.lessonId === step.lessonId) : undefined;
    return { target: { kind: "lesson", lessonId: (suggested ?? drafts[0]).lessonId }, cause: "draft-lesson" };
  }
  if (step?.kind === "test" && home.tests.some((test) => test.formId === step.formId)) {
    return { target: { kind: "test", formId: step.formId }, cause: "next" };
  }
  if (step?.kind === "lesson" && home.lessons.some((lesson) => lesson.lessonId === step.lessonId)) {
    return { target: { kind: "lesson", lessonId: step.lessonId }, cause: "next" };
  }
  if (step?.kind === "review") return { target: { kind: "review" }, cause: "next" };
  const mock = home.tests.find((test) => test.kind === "mock" && test.lastResult === null);
  return mock ? { target: { kind: "test", formId: mock.formId }, cause: "mock" } : { target: null, cause: "done" };
}

/** Первый непройденный урок (не практика), у темы которого пройдены предпосылки с уроками: ссылка «сразу к уроку». */
export function cscaFirstLesson(home: CscaHome): CscaLessonSummary | null {
  const open = (topic: CscaTopic) => topic.metadata.prerequisites.every((key) => {
    const before = home.topics.find((entry) => entry.topicKey === key);
    return !before || !before.hasLessons || before.lessonCompleted;
  });
  return cscaLessonsInOrder(home).find((lesson) => {
    if (lesson.completed || lesson.metadata.kind !== "lesson") return false;
    const topic = home.topics.find((entry) => entry.topicKey === lesson.metadata.topic_key);
    return topic !== undefined && open(topic);
  }) ?? null;
}

export type CscaContinueView = Readonly<{
  target: CscaTarget | null;
  /** «Урок дня», «Сначала», «Тест идёт»: тише названия, в одном заголовке. */
  lead: string | null;
  title: string;
  /** «Практика», «5 мин», «Заданий: 3». */
  meta: readonly string[];
  /** Только там, где без слов непонятно: диагностика и «всё пройдено». */
  note: string | null;
  action: string | null;
  /** Пока диагностика не пройдена, можно начать с урока. */
  skip: Readonly<{ lessonId: string; label: string }> | null;
}>;

function testMeta(test: CscaTestSummary, strings: Strings): string[] {
  return [formatPortalString(strings.testItems, { count: String(test.itemsTotal) }), cscaDurationText(test.durationSeconds, strings)];
}

/** «30 мин» или «7 мин 30 с». */
export function cscaDurationText(seconds: number, strings: Strings): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return s === 0
    ? formatPortalString(strings.durationMinutes, { m: String(m) })
    : formatPortalString(strings.durationMinutesSeconds, { m: String(m), s: String(s) });
}

export function cscaContinueView(home: CscaHome, locale: Locale, strings: Strings): CscaContinueView {
  const { target, cause } = cscaContinue(home);
  const started = cscaStarted(home);
  const action = started ? strings.continue : strings.testStart;
  if (target?.kind === "test") {
    const test = home.tests.find((entry) => entry.formId === target.formId)!;
    const diagnostic = test.kind === "diagnostic";
    const first = diagnostic && cause === "next";
    const lesson = first ? cscaFirstLesson(home) : null;
    return {
      target,
      lead: cause === "running-test" ? strings["path.runningLead"] : started ? strings["path.nextLead"] : strings["path.firstLead"],
      title: pick(locale, test.metadata.title_ru, test.metadata.title_ky),
      meta: testMeta(test, strings),
      note: first ? strings["nextStep.testWhy"] : null,
      action: cause === "running-test" ? strings.testResume : action,
      skip: lesson ? { lessonId: lesson.lessonId, label: strings["path.skip"] } : null,
    };
  }
  if (target?.kind === "lesson") {
    const lesson = home.lessons.find((entry) => entry.lessonId === target.lessonId)!;
    return {
      target,
      lead: strings["path.lessonLead"],
      title: pick(locale, lesson.metadata.title_ru, lesson.metadata.title_ky),
      meta: [
        strings[`kind.${lesson.metadata.kind}`],
        formatPortalString(strings.minutes, { n: String(lesson.metadata.est_minutes) }),
        formatPortalString(strings.itemsCount, { count: String(lesson.exercisesTotal) }),
      ],
      note: null,
      action,
      skip: null,
    };
  }
  if (target?.kind === "review") {
    return {
      target,
      lead: strings["path.todayLead"],
      title: strings["nextStep.reviewTitle"],
      meta: [formatPortalString(strings.reviewDue, { count: String(home.review.dueCount) })],
      note: null,
      action,
      skip: null,
    };
  }
  return { target: null, lead: null, title: strings["nextStep.noneTitle"], meta: [], note: strings["nextStep.noneWhy"], action: null, skip: null };
}

// ---- путь: диагностика, модули, пробный тест --------------------------------------------------------------------------

export type CscaStageStatus = "done" | "current" | "todo";

export type CscaPathLesson = Readonly<{
  lessonId: string;
  lessonKey: string;
  kind: "lesson" | "practice";
  kindLabel: string;
  /** «18 мин · Пройден». */
  meta: string;
  done: boolean;
}>;

export type CscaPathTopic = Readonly<{
  topicKey: string;
  title: string;
  state: CscaTopicState;
  lessons: readonly CscaPathLesson[];
}>;

export type CscaTestStage = Readonly<{
  kind: "test";
  formId: string;
  formKey: string;
  status: CscaStageStatus;
  title: string;
  meta: string;
  last: Readonly<{ attemptId: string; completedAt: string; correct: number; total: number }> | null;
  action: string;
}>;

export type CscaModuleStage = Readonly<{
  kind: "module";
  section: number;
  status: CscaStageStatus;
  /** «Модуль 2». */
  label: string;
  title: string;
  /** «Пройдено 1 из 7» или «Уроков пока нет». */
  progress: string;
  states: readonly CscaTopicState[];
  topics: readonly CscaPathTopic[];
  /** Темы без уроков: одной свёрнутой строкой. */
  quiet: readonly Readonly<{ topicKey: string; title: string; state: CscaTopicState }>[];
}>;

export type CscaStage = CscaTestStage | CscaModuleStage;

export type CscaPath = Readonly<{
  topicsDone: number;
  topicsTotal: number;
  stages: readonly CscaStage[];
  /** Куда ведёт «Продолжить»: урок подсвечен в своём модуле, у теста нет второй кнопки в пути. */
  currentLessonId: string | null;
  currentTestId: string | null;
}>;

function testStage(test: CscaTestSummary, locale: Locale, strings: Strings): Omit<CscaTestStage, "status"> {
  const last = test.lastResult;
  return {
    kind: "test",
    formId: test.formId,
    formKey: test.formKey,
    title: pick(locale, test.metadata.title_ru, test.metadata.title_ky),
    meta: testMeta(test, strings).join(" · "),
    last: last ? { attemptId: last.attemptId, completedAt: last.completedAt, correct: last.correctCount, total: last.itemsTotal } : null,
    action: test.draft ? strings.testContinue : last ? strings.repeat : strings.testStart,
  };
}

function moduleStage(home: CscaHome, section: CscaHome["modules"][number]["metadata"]["sections"][number], locale: Locale, strings: Strings): Omit<CscaModuleStage, "status"> & { complete: boolean } {
  const topics = home.topics.filter((topic) => topic.metadata.section === section.section).sort((a, b) => a.orderIndex - b.orderIndex);
  const lessonsOf = (topicKey: string) => cscaLessonsInOrder(home).filter((lesson) => lesson.metadata.topic_key === topicKey);
  const rich = topics.filter((topic) => topic.hasLessons && lessonsOf(topic.topicKey).length > 0);
  const done = topics.filter((topic) => topic.lessonCompleted).length;
  const title = (topic: CscaTopic) => pick(locale, topic.metadata.title_ru, topic.metadata.title_ky);
  return {
    kind: "module",
    section: section.section,
    label: formatPortalString(strings.sectionLabel, { n: String(section.section) }),
    title: pick(locale, section.title_ru, section.title_ky),
    progress: rich.length > 0 ? formatPortalString(strings.moduleDone, { done: String(done), total: String(topics.length) }) : strings["path.noLessons"],
    complete: rich.length > 0 && rich.every((topic) => topic.lessonCompleted),
    states: topics.map((topic) => topic.state),
    topics: rich.map((topic) => ({
      topicKey: topic.topicKey,
      title: title(topic),
      state: topic.state,
      lessons: lessonsOf(topic.topicKey).map((lesson) => {
        const status = lesson.draftAttemptId ? strings.lessonStarted : lesson.completed ? strings.lessonDone : null;
        return {
          lessonId: lesson.lessonId,
          lessonKey: lesson.lessonKey,
          kind: lesson.metadata.kind,
          kindLabel: strings[`kind.${lesson.metadata.kind}`],
          meta: `${formatPortalString(strings.minutes, { n: String(lesson.metadata.est_minutes) })}${status ? ` · ${status}` : ""}`,
          done: lesson.completed,
        };
      }),
    })),
    quiet: topics.filter((topic) => !rich.includes(topic)).map((topic) => ({ topicKey: topic.topicKey, title: title(topic), state: topic.state })),
  };
}

/**
 * Диагностика, модули программы и пробный тест по порядку. «Вы здесь» — этап, в который ведёт «Продолжить»; у повторения и
 * «всё пройдено» своего этапа нет, тогда первый непройденный.
 */
export function cscaPath(home: CscaHome, locale: Locale, strings: Strings): CscaPath {
  const { target } = cscaContinue(home);
  const lesson = target?.kind === "lesson" ? home.lessons.find((entry) => entry.lessonId === target.lessonId) : undefined;
  const currentSection = lesson ? sectionOf(home, lesson.metadata.topic_key) : null;
  // Диагностика засчитана и после прежнего её варианта: сервер тогда уже не называет её следующим шагом (контракт §12).
  const next = home.nextStep;
  const diagnosticDue = next?.kind === "test" && home.tests.some((test) => test.kind === "diagnostic" && test.formId === next.formId);
  const tests = (kind: CscaTestSummary["kind"]) => home.tests.filter((test) => test.kind === kind).map((test) => {
    const complete = test.lastResult !== null || (kind === "diagnostic" && !diagnosticDue);
    return {
      stage: testStage(test, locale, strings),
      complete,
      here: target?.kind === "test" && target.formId === test.formId,
      open: !complete,
    };
  });
  const modules = (home.modules[0]?.metadata.sections ?? [])
    .filter((section) => home.topics.some((topic) => topic.metadata.section === section.section))
    .map((section) => {
      const { complete, ...stage } = moduleStage(home, section, locale, strings);
      return { stage, complete, here: section.section === currentSection, open: !complete && stage.topics.length > 0 };
    });
  const entries = [...tests("diagnostic"), ...modules, ...tests("mock")];
  const here = entries.findIndex((entry) => entry.here);
  const current = here >= 0 ? here : entries.findIndex((entry) => entry.open);
  return {
    topicsDone: home.topics.filter((topic) => topic.lessonCompleted).length,
    topicsTotal: home.topics.length,
    currentLessonId: lesson?.lessonId ?? null,
    currentTestId: target?.kind === "test" ? target.formId : null,
    stages: entries.map(({ stage, complete }, index) => ({
      ...stage,
      status: index === current ? "current" : complete ? "done" : "todo",
    }) as CscaStage),
  };
}

// ---- до экзамена --------------------------------------------------------------------------------------------------------

/** Строка «до экзамена»: ближайшая ещё не начавшаяся сессия csca.cn (сегодняшняя считается). Нет такой - строки нет. */
export function cscaExamRow(home: CscaHome, locale: Locale, strings: Strings): Readonly<{ label: string; dates: string }> | null {
  const next = [...home.sessions]
    .sort((a, b) => a.examFrom.localeCompare(b.examFrom))
    .find((session) => daysBetween(home.today, session.examFrom) >= 0);
  if (!next) return null;
  const days = daysBetween(home.today, next.examFrom);
  const form = new Intl.PluralRules(locale === "ky" ? "ky" : "ru").select(days);
  const unit = strings[form === "one" ? "tile.days.one" : form === "few" ? "tile.days.few" : "tile.days.many"];
  const labels = sessionLabels([next], locale, strings, { serverNow: home.serverNow, today: home.today });
  return {
    label: days === 0 ? strings["path.examToday"] : formatPortalString(strings["path.toExam"], { days: String(days), unit }),
    dates: labels[next.sessionKey]?.dates ?? cscaDayLabel(next.examFrom, locale),
  };
}
