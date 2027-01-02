// Модель «Учёбы» без экрана: отсчёт и дата экзамена, этап плана по следующему шагу, пройденные темы, сумма уроков английского и
// состояние строки теста. Данные синтетические (фикстуры CSCA и каталога тестов).
import { readFileSync } from "node:fs";
import path from "node:path";

import { getPortalStrings } from "@web/lib/portal/i18n";
import type { CscaHome } from "@web/lib/portal/csca";
import { parseCscaHome } from "@web/lib/portal/csca";

import { cscaStudyView, englishTotals, studyTestRows } from "@/features/hub/study-model";
import { SHELL_KY, SHELL_RU } from "@/i18n/strings-shell";
import { ATTEMPT_ID, OTHER_ATTEMPT_ID, catalogFixture } from "@/test-fixtures/assessment";

const raw = () => JSON.parse(readFileSync(path.join(__dirname, "../../../test-fixtures/csca/csca_home_after.json"), "utf8"));
// Начатый пробный тест фикстуры снят: идущий тест главнее урока (отдельный случай ниже), а проверяются урок, тест и повторение.
const home = (change: (value: Record<string, any>) => void = () => undefined): CscaHome => {
  const value = raw();
  for (const test of value.tests) test.draft = null;
  change(value);
  return parseCscaHome(value);
};
const RU = { exam: SHELL_RU["shell.studyExam"], toExam: SHELL_RU["shell.studyToExam"], topicsDone: SHELL_RU["shell.studyTopicsDone"] };
const KY = { exam: SHELL_KY["shell.studyExam"], toExam: SHELL_KY["shell.studyToExam"], topicsDone: SHELL_KY["shell.studyTopicsDone"] };
const c = getPortalStrings("csca", "ru");
const MOCK_ID = "7b2be4a6-09b7-535e-860f-b7c9237ef813";
const MOCK_KEY = (raw().tests as { formId: string; formKey: string }[]).find((test) => test.formId === MOCK_ID)?.formKey;
const DIAGNOSTIC = (raw().tests as { formId: string; formKey: string }[]).find((test) => test.formKey === "csca-math-diagnostic-1");
/** Всё пройдено: шага сервера нет, оба теста с итогом. */
const finished = (value: Record<string, any>) => {
  value.nextStep = null;
  for (const test of value.tests) test.lastResult = test.lastResult ?? { attemptId: "71b33fd0-e89b-4102-8374-182354aa8882", completion: "submitted", completedAt: value.serverNow, itemsTotal: 6, answeredCount: 6, correctCount: 4, correctShare: 0.67 };
};

describe("карточка CSCA: cscaStudyView", () => {
  it("сессия студента не выбрана или выбрана ближайшая: дата, число дней и слово в нужной форме", () => {
    expect(cscaStudyView(home(), "ru", c, RU)).toMatchObject({ examLine: "Экзамен 14 ноября", countdown: { value: "29", label: "дней до экзамена" } });
    expect(cscaStudyView(home((v) => (v.targetSessionKey = null)), "ru", c, RU)).toMatchObject({ examLine: "Экзамен 14 ноября", countdown: { value: "29" } });
    expect(cscaStudyView(home((v) => (v.today = "2026-11-12")), "ru", c, RU).countdown).toEqual({ value: "2", label: "дня до экзамена" });
    expect(cscaStudyView(home((v) => (v.today = "2026-11-13")), "ru", c, RU).countdown).toEqual({ value: "1", label: "день до экзамена" });
    // Кыргызский: одна форма слова «күн».
    const ky = cscaStudyView(home(), "ky", getPortalStrings("csca", "ky"), KY);
    expect(ky.countdown).toEqual({ value: "29", label: "күн экзаменге чейин" });
  });

  it("отсчёт до ближайшей сессии, как на «Главной» и в плитке «Ближайший экзамен»: выбор «Готовлюсь к этой» число не меняет", () => {
    expect(cscaStudyView(home((v) => (v.targetSessionKey = "2027-03")), "ru", c, RU).countdown).toEqual(cscaStudyView(home((v) => (v.targetSessionKey = null)), "ru", c, RU).countdown);
  });

  it("этап: модуль следующего урока; у теста и повторения - сам шаг; шагов нет - «пройдены»", () => {
    expect(cscaStudyView(home(), "ru", c, RU).stage).toBe("Модуль 2 · Функции");
    const test = cscaStudyView(home((v) => (v.nextStep = { kind: "test", formId: MOCK_ID, formKey: MOCK_KEY })), "ru", c, RU);
    expect(test.stage).toBe("Пробный тест");
    expect(test.next).toEqual({ kind: "test", formId: MOCK_ID });
    const review = cscaStudyView(home((v) => (v.nextStep = { kind: "review" })), "ru", c, RU);
    expect(review.stage).toBe("Повторить ошибки");
    expect(review.next).toEqual({ kind: "review" });
    const none = cscaStudyView(home(finished), "ru", c, RU);
    expect(none.stage).toBe("Опубликованные уроки пройдены");
    expect(none.next).toBeNull();
    // Шага сервера нет, а пробный тест не проходили: вести к нему, а не в тупик.
    const mock = cscaStudyView(home((v) => (v.nextStep = null)), "ru", c, RU);
    expect(mock.next).toEqual({ kind: "test", formId: MOCK_ID });
  });

  it("идущий тест на время главнее следующего урока: часы уже идут", () => {
    const running = cscaStudyView(home((v) => (v.tests[1].draft = raw().tests[1].draft)), "ru", c, RU);
    expect(running.next).toEqual({ kind: "test", formId: MOCK_ID });
    expect(running.stage).toBe("Пробный тест");
    expect(running.actionLabel).toBe("Продолжить тест");
  });

  it("подпись главной кнопки: кто ещё не занимался - «Начать», кто занимался - «Продолжить», как в разделе", () => {
    expect(cscaStudyView(home(), "ru", c, RU).actionLabel).toBe("Продолжить");
    const fresh = parseCscaHome(JSON.parse(readFileSync(path.join(__dirname, "../../../test-fixtures/csca/csca_home_fresh.json"), "utf8")));
    expect(cscaStudyView(fresh, "ru", c, RU)).toMatchObject({ actionLabel: "Начать", stage: "Диагностика" });
    expect(cscaStudyView(home((v) => (v.nextStep = { kind: "test", formId: DIAGNOSTIC?.formId, formKey: DIAGNOSTIC?.formKey })), "ru", c, RU).actionLabel).toBe("Продолжить");
    expect(cscaStudyView(home(finished), "ru", c, RU).actionLabel).toBe("Продолжить");
  });

  it("«Повторить ошибки» только когда на сегодня есть что повторять и главная кнопка ведёт не к повторению", () => {
    expect(cscaStudyView(home(), "ru", c, RU).showReview).toBe(false);
    expect(cscaStudyView(home((v) => (v.review.dueCount = 3)), "ru", c, RU).showReview).toBe(true);
    expect(cscaStudyView(home((v) => ((v.review.dueCount = 3), (v.nextStep = { kind: "review" }))), "ru", c, RU).showReview).toBe(false);
  });

  it("пройдено: темы с пройденным уроком из всех тем программы, со словом «тем» (как плитка «Темы» раздела)", () => {
    expect(cscaStudyView(home(), "ru", c, RU)).toMatchObject({ done: 1, total: 28, doneLabel: "Пройдено тем: 1 из 28" });
    expect(cscaStudyView(home(), "ky", getPortalStrings("csca", "ky"), KY).doneLabel).toBe("Өтүлгөн темалар: 28 ичинен 1");
  });
});

describe("английский и тесты", () => {
  it("уроки всех модулей вместе; модулей нет - ноль из нуля", () => {
    expect(englishTotals([{ lessonsCompleted: 2, lessonsTotal: 12 }, { lessonsCompleted: 1, lessonsTotal: 4 }])).toEqual({ done: 3, total: 16 });
    expect(englishTotals([])).toEqual({ done: 0, total: 0 });
  });

  it("строка теста: черновик, найденный в попытках, - «Продолжить»; без попытки в списке черновик не считается", () => {
    const s = getPortalStrings("tests", "ru");
    const attempt = { attemptId: ATTEMPT_ID, instrumentKey: "english36", version: "1.0.0", status: "draft", revision: 1, answeredCount: 7, questionCount: 36, createdAt: "2026-11-09T09:00:00+00:00", updatedAt: "2026-11-09T09:00:00+00:00", completedAt: null } as const;
    const draft = studyTestRows({ ...catalogFixture("english36", { draft: ATTEMPT_ID, completed: OTHER_ATTEMPT_ID }), attempts: [attempt] } as never, s);
    expect(draft[0]).toMatchObject({ status: "В процессе · 7 из 36", state: "draft", action: "Продолжить", attemptId: null });
    const lost = studyTestRows(catalogFixture("english36", { draft: ATTEMPT_ID, completed: OTHER_ATTEMPT_ID }) as never, s);
    expect(lost[0]).toMatchObject({ status: "Завершён", state: "done", action: "Открыть результат", attemptId: OTHER_ATTEMPT_ID });
    expect(studyTestRows(catalogFixture("english36") as never, s)[0]).toMatchObject({ status: "Не начат", state: "new", action: "Начать" });
  });

  it("профориентации (тест интересов ORVIS) среди строк «Учёбы» нет: она только в «Профессиях» (замечание владельца 02.12.2026, «да, исправь это» 03.12)", () => {
    const s = getPortalStrings("tests", "ru");
    expect(studyTestRows(catalogFixture("orvis92", { completed: OTHER_ATTEMPT_ID }) as never, s)).toEqual([]);
    const both = { instruments: [...catalogFixture("orvis92").instruments, ...catalogFixture("english36").instruments], attempts: [] };
    expect(studyTestRows(both as never, s).map((row) => row.key)).toEqual(["english36"]);
  });
});
