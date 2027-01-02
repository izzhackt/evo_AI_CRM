// Вкладка «Учёба» нового вида (30.11.2026): карточка CSCA только для Китая (дата и отсчёт до выбранного, без выбора - ближайшего
// экзамена, план с этапом и пройденными темами, кнопка следующего шага с подписью раздела и «Повторить ошибки», когда есть что
// повторять), строка «Уроки английского» с прогрессом всех модулей, строки тестов с состоянием и одним действием (без профориентации)
// и «Все тесты», последней - карточка «Университеты» со счётом избранного (замечание шефа 02.12.2026: из «Ещё» в «Учёбу»).
// Чтения идут по настоящему пути приложения на поддельном транспорте; данные синтетические.
import { readFileSync } from "node:fs";
import path from "node:path";

import { act, fireEvent, screen, within } from "@testing-library/react-native";
import { router } from "expo-router";
import { StyleSheet } from "react-native";

import { StudyScreen } from "@/features/hub/StudyScreen";
import { lightTokens } from "@/theme/tokens.generated";
import { ATTEMPT_ID, OTHER_ATTEMPT_ID, catalogFixture } from "@/test-fixtures/assessment";
import { modulesFixture } from "@/test-fixtures/english";
import { byIds, favorites, saved } from "@/test-fixtures/home";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { failure, fakeTransport } from "@/test-fixtures/universities";

jest.mock("expo-router", () => ({
  useNavigation: () => ({ getState: () => undefined, getParent: () => undefined, dispatch: jest.fn() }),
  router: { navigate: jest.fn(), dismissTo: jest.fn() },
  useRouter: () => ({ back: jest.fn(), canGoBack: () => true, navigate: jest.fn() }),
}));

const flat = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;
// Начатый пробный тест фикстуры снят: идущий тест главнее урока (проверен в study-model.test.ts), а здесь урок и повторение.
const cscaHome = (change: (raw: Record<string, any>) => void = () => undefined) => {
  const raw = JSON.parse(readFileSync(path.join(__dirname, "../../../test-fixtures/csca/csca_home_after.json"), "utf8"));
  for (const test of raw.tests) test.draft = null;
  change(raw);
  return raw;
};
const NEXT_LESSON = "22f0395c-b56d-5da0-8667-adec8f92a4e2";
/** Куда вёл последний переход (параметры перехода, например якорь стека CSCA, здесь не проверяются). */
const lastRoute = () => jest.mocked(router.navigate).mock.calls.at(-1)?.[0];

const draftAttempt = {
  attemptId: ATTEMPT_ID,
  instrumentKey: "english36",
  version: "1.0.0",
  status: "draft",
  revision: 2,
  answeredCount: 5,
  questionCount: 36,
  createdAt: "2026-11-09T09:00:00+00:00",
  updatedAt: "2026-11-09T22:05:00+00:00",
  completedAt: null,
};
const catalog = {
  instruments: [...catalogFixture("english36", { draft: ATTEMPT_ID }).instruments, ...catalogFixture("orvis92", { completed: OTHER_ATTEMPT_ID }).instruments],
  attempts: [draftAttempt],
};

function handlers(country: string | null, extra: Record<string, unknown> = {}) {
  return {
    student_country_choice_v1: country ? saved(country) : { country: null, source: "none", savedAt: null },
    learning_track_home_v1: cscaHome(),
    learning_modules_v1: modulesFixture([{ n: 1, completed: true }, { n: 2, completed: true }, { n: 3, draft: true }, { n: 4 }], [{ title: "Второй модуль" }]),
    student_assessments_v1: catalog,
    student_university_favorites_v1: favorites(2),
    student_university_catalog_by_ids_v1: byIds,
    ...extra,
  };
}

async function open(country: string | null = "CN", extra: Record<string, unknown> = {}, lang: "ru" | "ky" = "ru") {
  const fake = fakeTransport(handlers(country, extra));
  const view = await renderPortal(<StudyScreen />, testApi(fake.transport), lang);
  await screen.findByTestId("study-test-english36");
  return { ...fake, ...view };
}

beforeEach(() => jest.mocked(router.navigate).mockClear());

describe("оглавление «Учёба»", () => {
  it("крупный заголовок «Учёба» 30 pt жирным; секции «Английский» и «Тесты» со счётчиком тестов на «Учёбе» (профориентации здесь нет)", async () => {
    await open("MY");
    const title = screen.getByTestId("title-study");
    expect(title).toHaveTextContent("Учёба");
    expect(title.props.accessibilityRole).toBe("header");
    expect(flat(title)).toMatchObject({ fontSize: 30, fontFamily: "GolosText-Bold" });
    // «Английский» - и заголовок секции, и название теста английского: заголовок один.
    expect(screen.getAllByText("Английский").filter((node) => node.props.accessibilityRole === "header")).toHaveLength(1);
    const tests = within(screen.getByTestId("study-tests"));
    expect(tests.getByText("Тесты").props.accessibilityRole).toBe("header");
    expect(tests.getByText("1")).toBeTruthy();
  });

  it("не Китай: карточки CSCA нет; выбор страны не прочитался - тоже нет", async () => {
    await open("MY");
    expect(screen.queryByTestId("study-csca")).toBeNull();
    await open(null, { student_country_choice_v1: failure("XX000", 500) });
    expect(screen.queryByTestId("study-csca")).toBeNull();
  });
});

describe("карточка CSCA (только Китай)", () => {
  it("шапка: «CSCA» с шевроном, «Экзамен 14 ноября» и 29 «дней до экзамена» (выбранная сессия, она же ближайшая); нажатие открывает раздел", async () => {
    await open();
    expect(await screen.findByTestId("study-csca-exam")).toHaveTextContent("Экзамен 14 ноября");
    const head = screen.getByTestId("study-csca-open");
    expect(within(head).getByText("CSCA")).toBeTruthy();
    // Шеврон у названия говорит, что шапка - переход (значок рисуется векторным элементом).
    expect(within(head).getByTestId("study-csca-chevron")).toBeTruthy();
    const countdown = within(screen.getByTestId("study-csca-countdown"));
    expect(flat(countdown.getByText("29"))).toMatchObject({ fontSize: 34, fontFamily: "GolosText-Bold" });
    expect(countdown.getByText("дней до экзамена")).toBeTruthy();
    expect(head.props.accessibilityLabel).toBe("CSCA. Экзамен 14 ноября. 29 дней до экзамена");
    await fireEvent.press(head);
    expect(router.navigate).toHaveBeenCalledWith("/csca");
  });

  it("студент выбрал мартовскую сессию: отсчёт всё равно к ближайшей, как у карточки CSCA на «Главной» (веб `nearestCscaSession`)", async () => {
    await open("CN", { learning_track_home_v1: cscaHome((raw) => (raw.targetSessionKey = "2027-03")) });
    expect(await screen.findByTestId("study-csca-exam")).toHaveTextContent("Экзамен 14 ноября");
    expect(within(screen.getByTestId("study-csca-countdown")).queryByText("148")).toBeNull();
  });

  it("«План до экзамена»: этап - модуль со следующим уроком, «Пройдено тем: 1 из 28» и полоса цветом текста на фоне страницы", async () => {
    await open();
    const plan = within(await screen.findByTestId("study-csca-plan"));
    expect(plan.getByText("План до экзамена")).toBeTruthy();
    expect(screen.getByTestId("study-csca-stage")).toHaveTextContent("Модуль 2 · Функции");
    expect(screen.getByTestId("study-csca-done")).toHaveTextContent("Пройдено тем: 1 из 28");
    expect(flat(screen.getByTestId("study-csca-plan"))).toMatchObject({ backgroundColor: lightTokens.bg, borderRadius: 14, padding: 12 });
    const bar = screen.getByTestId("study-csca-bar");
    expect(bar.props.accessibilityLabel).toBe("Пройдено тем: 1 из 28");
    expect(bar.props.accessibilityValue).toEqual({ min: 0, max: 28, now: 1 });
    expect(flat(screen.getByTestId("study-csca-bar-fill")).backgroundColor).toBe(lightTokens.text);
  });

  it("красная кнопка «Продолжить» ведёт на следующий шаг раздела; повторять нечего - «Повторить ошибки» нет", async () => {
    await open();
    const next = await screen.findByTestId("study-csca-continue");
    expect(next).toHaveTextContent("Продолжить");
    expect(next.props.accessibilityLabel).toBe("Продолжить: Модуль 2 · Функции");
    expect(flat(next).backgroundColor).toBe(lightTokens.accent);
    await fireEvent.press(next);
    expect(lastRoute()).toEqual({ pathname: "/csca/lesson/[lessonId]", params: { lessonId: NEXT_LESSON } });
    // В фикстуре на сегодня к повторению ничего (`dueCount: 0`), как и у раздела: кнопки нет.
    expect(screen.queryByTestId("study-csca-review")).toBeNull();
  });

  it("есть что повторять сегодня: «Повторить ошибки» ведёт к ошибкам; следующий шаг сам повторение - вторая кнопка не дублирует главную", async () => {
    await open("CN", { learning_track_home_v1: cscaHome((raw) => (raw.review.dueCount = 4)) });
    const review = await screen.findByTestId("study-csca-review");
    expect(review).toHaveTextContent("Повторить ошибки");
    await fireEvent.press(review);
    expect(lastRoute()).toBe("/csca/review");
    await open("CN", { learning_track_home_v1: cscaHome((raw) => ((raw.review.dueCount = 4), (raw.nextStep = { kind: "review" }))) });
    expect(await screen.findByTestId("study-csca-stage")).toHaveTextContent("Повторить ошибки");
    await fireEvent.press(screen.getByTestId("study-csca-continue"));
    expect(lastRoute()).toBe("/csca/review");
    expect(screen.queryByTestId("study-csca-review")).toBeNull();
  });

  it("шагов нет: этап - «Опубликованные уроки пройдены», «Продолжить» открывает «Занятия»", async () => {
    await open("CN", {
      learning_track_home_v1: cscaHome((raw) => {
        raw.nextStep = null;
        for (const test of raw.tests) test.lastResult = test.lastResult ?? { attemptId: "71b33fd0-e89b-4102-8374-182354aa8882", completion: "submitted", completedAt: raw.serverNow, itemsTotal: 6, answeredCount: 6, correctCount: 4, correctShare: 0.67 };
      }),
    });
    expect(await screen.findByTestId("study-csca-stage")).toHaveTextContent("Опубликованные уроки пройдены");
    await fireEvent.press(screen.getByTestId("study-csca-continue"));
    expect(router.navigate).toHaveBeenCalledWith("/csca?view=lessons");
  });

  it("день экзамена: «Сегодня» без подписи; будущих сессий нет - «Даты не опубликованы» без отсчёта", async () => {
    await open("CN", { learning_track_home_v1: cscaHome((raw) => (raw.today = "2026-11-14")) });
    const countdown = within(await screen.findByTestId("study-csca-countdown"));
    expect(countdown.getByText("Сегодня")).toBeTruthy();
    expect(countdown.queryByText(/до экзамена/)).toBeNull();
    await open("CN", { learning_track_home_v1: cscaHome((raw) => (raw.sessions = [])) });
    expect(await screen.findByTestId("study-csca-exam")).toHaveTextContent("Даты не опубликованы");
    expect(screen.queryByTestId("study-csca-countdown")).toBeNull();
  });

  it("чтение CSCA не удалось: остаётся шапка-переход без плана и кнопок (ошибку с повтором покажет сам раздел)", async () => {
    await open("CN", { learning_track_home_v1: failure("XX000", 500) });
    const head = await screen.findByTestId("study-csca-open");
    expect(screen.queryByTestId("study-csca-plan")).toBeNull();
    expect(screen.queryByTestId("study-csca-continue")).toBeNull();
    await fireEvent.press(head);
    expect(router.navigate).toHaveBeenCalledWith("/csca");
  });
});

describe("«Уроки английского»", () => {
  it("строка: пройденные уроки всех модулей и полоса; нажатие открывает раздел", async () => {
    await open("MY");
    const row = screen.getByTestId("study-english");
    expect(within(row).getByText("Уроки английского")).toBeTruthy();
    expect(screen.getByTestId("study-english-progress")).toHaveTextContent("Пройдено уроков: 2 из 5");
    expect(screen.getByTestId("study-english-bar").props.accessibilityValue).toEqual({ min: 0, max: 5, now: 2 });
    expect(row.props.accessibilityLabel).toBe("Уроки английского. Пройдено уроков: 2 из 5");
    await fireEvent.press(row);
    expect(router.navigate).toHaveBeenCalledWith("/english");
  });

  it("модули не прочитались: строка остаётся переходом без прогресса", async () => {
    await open("MY", { learning_modules_v1: failure("XX000", 500) });
    expect(screen.queryByTestId("study-english-progress")).toBeNull();
    await fireEvent.press(screen.getByTestId("study-english"));
    expect(router.navigate).toHaveBeenCalledWith("/english");
  });
});

describe("«Тесты»", () => {
  it("строка на тест: черновик «В процессе · 5 из 36» с «Продолжить», завершённый «Завершён» с «Открыть результат»", async () => {
    await open("MY");
    const english = within(screen.getByTestId("study-test-english36"));
    expect(screen.getByTestId("study-test-status-english36")).toHaveTextContent("В процессе · 5 из 36");
    expect(english.getByText("Продолжить")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("study-test-english36"));
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/tests/[key]", params: { key: "english36", from: "study" } });
    await open("MY", { student_assessments_v1: catalogFixture("english36", { completed: OTHER_ATTEMPT_ID }) });
    expect(screen.getByTestId("study-test-status-english36")).toHaveTextContent("Завершён");
    expect(flat(screen.getByTestId("study-test-status-english36")).color).toBe(lightTokens.ok);
    expect(within(screen.getByTestId("study-test-english36")).getByText("Открыть результат")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("study-test-english36"));
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/tests/[key]", params: { key: "english36", attempt: OTHER_ATTEMPT_ID, from: "study" } });
  });

  it("профориентации на «Учёбе» нет: она только в «Профессиях» во вкладке «Ещё» (замечание владельца 02.12.2026, «да, исправь это» 03.12); «Все тесты» на месте и ведут на «Тесты»", async () => {
    await open("MY");
    expect(screen.queryByTestId("study-test-orvis92")).toBeNull();
    expect(screen.queryByText("Профориентация")).toBeNull();
    await fireEvent.press(screen.getByTestId("study-tests-all"));
    expect(router.navigate).toHaveBeenCalledWith("/tests");
  });

  it("в каталоге только профориентация: тестов на «Учёбе» нет вовсе - «Тесты готовятся», без счётчика и без «Все тесты» (на странице «Тесты» её тоже нет)", async () => {
    const only = fakeTransport(handlers("MY", { student_assessments_v1: catalogFixture("orvis92", { completed: OTHER_ATTEMPT_ID }) }));
    await renderPortal(<StudyScreen />, testApi(only.transport));
    expect(await screen.findByTestId("study-tests-empty")).toBeTruthy();
    expect(screen.queryByTestId("study-tests-all")).toBeNull();
    expect(screen.queryByTestId("study-test-orvis92")).toBeNull();
    expect(within(screen.getByTestId("study-tests")).queryByText("1")).toBeNull();
  });

  it("новый тест: «Не начат» и «Начать»; читалка слышит название, состояние и действие одной строкой", async () => {
    await open("MY", { student_assessments_v1: catalogFixture("english36") });
    const row = screen.getByTestId("study-test-english36");
    expect(row.props.accessibilityLabel).toBe("Английский. Не начат. Начать");
    expect(row.props.accessibilityRole).toBe("button");
  });

  it("пилюля действия уходит строкой под название, когда рядом не помещается (320 pt): название не рвётся посередине слова", async () => {
    await open("MY");
    expect(flat(screen.getByTestId("study-test-body-english36"))).toMatchObject({ flex: 1, flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" });
  });

  it("«Все тесты» у заголовка ведёт на страницу «Тесты» с историей; без тестов ссылки нет", async () => {
    await open("MY");
    const all = within(screen.getByTestId("study-tests")).getByTestId("study-tests-all");
    expect(all).toHaveTextContent("Все тесты");
    expect(all.props.accessibilityRole).toBe("link");
    expect(flat(all).minHeight).toBeGreaterThanOrEqual(44);
    await fireEvent.press(all);
    expect(router.navigate).toHaveBeenCalledWith("/tests");
    const empty = fakeTransport(handlers("MY", { student_assessments_v1: { instruments: [], attempts: [] } }));
    await renderPortal(<StudyScreen />, testApi(empty.transport));
    await screen.findByTestId("study-tests-empty");
    expect(screen.queryByTestId("study-tests-all")).toBeNull();
  });

  it("каталог не прочитался: плашка с повтором, повтор перечитывает", async () => {
    const fake = fakeTransport(handlers("MY", { student_assessments_v1: failure("XX000", 500) }));
    await renderPortal(<StudyScreen />, testApi(fake.transport));
    const alert = await screen.findByTestId("study-tests-error");
    const before = fake.calls.filter((c) => c.name === "student_assessments_v1").length;
    await fireEvent.press(within(alert).getByText("Повторить"));
    expect(fake.calls.filter((c) => c.name === "student_assessments_v1").length).toBeGreaterThan(before);
  });
});

describe("«Университеты» (замечание шефа 02.12.2026: из «Ещё» в «Учёбу»)", () => {
  it("последняя карточка вкладки: «В избранном: 2» (счёт, а не обещание списка), читалка слышит название и счёт; нажатие открывает каталог", async () => {
    await open("MY");
    const card = screen.getByTestId("study-universities");
    expect(await within(card).findByText("В избранном: 2")).toBeTruthy();
    expect(card.props.accessibilityLabel).toBe("Университеты. В избранном: 2");
    expect(card.props.accessibilityRole).toBe("button");
    expect(within(card).getByText("Университеты")).toBeTruthy();
    // Последняя: после секции «Тесты» (порядок в дереве оглавления).
    expect(screen.getAllByTestId(/^study-(tests|universities)$/u).map((node) => node.props.testID)).toEqual(["study-tests", "study-universities"]);
    await fireEvent.press(card);
    expect(router.navigate).toHaveBeenCalledWith("/universities");
  });

  it("избранного нет: только название, без строки счёта", async () => {
    await open("MY", { student_university_favorites_v1: [] });
    const card = screen.getByTestId("study-universities");
    expect(card.props.accessibilityLabel).toBe("Университеты");
    expect(screen.queryByTestId("study-universities-favorites")).toBeNull();
  });

  it("заголовка над карточкой нет (слово не повторяется дважды), поэтому над ней отступ как у заголовка секции (8 pt к зазору вкладки): она не читается третьей строкой блока «Тесты» (код-ревью #1636)", async () => {
    await open("MY");
    expect(flat(screen.getByTestId("study-universities-section"))).toMatchObject({ marginTop: 8 });
    expect(screen.getAllByText("Университеты").filter((node) => node.props.accessibilityRole === "header")).toHaveLength(0);
  });
});

describe("обновление и язык", () => {
  it("потянуть вниз перечитывает чтения экрана: CSCA, английский и тесты", async () => {
    const { calls } = await open();
    await screen.findByTestId("study-csca-plan");
    const count = (name: string) => calls.filter((c) => c.name === name).length;
    const before = ["learning_track_home_v1", "learning_modules_v1", "student_assessments_v1"].map(count);
    await act(async () => {
      screen.getByTestId("screen-scroll").props.refreshControl.props.onRefresh();
    });
    const after = ["learning_track_home_v1", "learning_modules_v1", "student_assessments_v1"].map(count);
    after.forEach((value, index) => expect(value).toBeGreaterThan(before[index] as number));
  });

  it("кыргызский: заголовок, план и подписи из словарей", async () => {
    await open("CN", {}, "ky");
    expect(screen.getByTestId("title-study")).toHaveTextContent("Окуу");
    expect(await screen.findByText("Экзаменге чейинки план")).toBeTruthy();
    expect(screen.getByText("Англис тили сабактары")).toBeTruthy();
    expect(screen.getByTestId("study-csca-continue")).toHaveTextContent("Улантуу");
    expect(screen.getByTestId("study-csca-done")).toHaveTextContent("Өтүлгөн темалар: 28 ичинен 1");
    expect(screen.getByTestId("study-tests-all")).toHaveTextContent("Бардык тесттер");
    expect(within(screen.getByTestId("study-universities")).getByText("Университеттер")).toBeTruthy();
    expect(await screen.findByText("Тандалмаларда: 2")).toBeTruthy();
  });
});
