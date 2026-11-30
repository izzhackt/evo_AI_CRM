// Вкладка «Учёба» нового вида (30.11.2026): карточка CSCA только для Китая (дата и отсчёт до ближайшего экзамена, план с этапом и
// пройденными темами, «Продолжить» к следующему шагу и «Повторить ошибки»), строка «Уроки английского» с прогрессом всех модулей и
// строки тестов с состоянием и одним действием. Чтения идут по настоящему пути приложения на поддельном транспорте; данные синтетические.
import { readFileSync } from "node:fs";
import path from "node:path";

import { act, fireEvent, screen, within } from "@testing-library/react-native";
import { router } from "expo-router";
import { StyleSheet } from "react-native";

import { StudyScreen } from "@/features/hub/StudyScreen";
import { lightTokens } from "@/theme/tokens.generated";
import { ATTEMPT_ID, OTHER_ATTEMPT_ID, catalogFixture } from "@/test-fixtures/assessment";
import { modulesFixture } from "@/test-fixtures/english";
import { saved } from "@/test-fixtures/home";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { failure, fakeTransport } from "@/test-fixtures/universities";

jest.mock("expo-router", () => ({
  router: { navigate: jest.fn(), dismissTo: jest.fn() },
  useRouter: () => ({ back: jest.fn(), canGoBack: () => true, navigate: jest.fn() }),
}));

const flat = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;
const cscaHome = (change: (raw: Record<string, any>) => void = () => undefined) => {
  const raw = JSON.parse(readFileSync(path.join(__dirname, "../../../test-fixtures/csca/csca_home_after.json"), "utf8"));
  change(raw);
  return raw;
};
const NEXT_LESSON = "22f0395c-b56d-5da0-8667-adec8f92a4e2";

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
    ...extra,
  };
}

async function open(country: string | null = "CN", extra: Record<string, unknown> = {}, lang: "ru" | "ky" = "ru") {
  const fake = fakeTransport(handlers(country, extra));
  const view = await renderPortal(<StudyScreen />, testApi(fake.transport), lang);
  await screen.findByTestId("study-test-orvis92");
  return { ...fake, ...view };
}

beforeEach(() => jest.mocked(router.navigate).mockClear());

describe("оглавление «Учёба»", () => {
  it("крупный заголовок «Учёба» 30 pt жирным; секции «Английский» и «Тесты» со счётчиком тестов", async () => {
    await open("MY");
    const title = screen.getByTestId("title-study");
    expect(title).toHaveTextContent("Учёба");
    expect(title.props.accessibilityRole).toBe("header");
    expect(flat(title)).toMatchObject({ fontSize: 30, fontFamily: "GolosText-Bold" });
    // «Английский» - и заголовок секции, и название теста английского: заголовок один.
    expect(screen.getAllByText("Английский").filter((node) => node.props.accessibilityRole === "header")).toHaveLength(1);
    const tests = within(screen.getByTestId("study-tests"));
    expect(tests.getByText("Тесты").props.accessibilityRole).toBe("header");
    expect(tests.getByText("2")).toBeTruthy();
  });

  it("не Китай: карточки CSCA нет; выбор страны не прочитался - тоже нет", async () => {
    await open("MY");
    expect(screen.queryByTestId("study-csca")).toBeNull();
    await open(null, { student_country_choice_v1: failure("XX000", 500) });
    expect(screen.queryByTestId("study-csca")).toBeNull();
  });
});

describe("карточка CSCA (только Китай)", () => {
  it("шапка: «CSCA», «Экзамен 14 ноября» и 29 «дней до экзамена» (ближайшая ещё не начавшаяся сессия); нажатие открывает раздел", async () => {
    await open();
    expect(await screen.findByTestId("study-csca-exam")).toHaveTextContent("Экзамен 14 ноября");
    expect(within(screen.getByTestId("study-csca")).getByText("CSCA")).toBeTruthy();
    const countdown = within(screen.getByTestId("study-csca-countdown"));
    expect(flat(countdown.getByText("29"))).toMatchObject({ fontSize: 34, fontFamily: "GolosText-Bold" });
    expect(countdown.getByText("дней до экзамена")).toBeTruthy();
    const head = screen.getByTestId("study-csca-open");
    expect(head.props.accessibilityLabel).toBe("CSCA. Экзамен 14 ноября. 29 дней до экзамена");
    await fireEvent.press(head);
    expect(router.navigate).toHaveBeenCalledWith("/csca");
  });

  it("«План до экзамена»: этап - модуль со следующим уроком, «Пройдено 1 из 28» и полоса цветом текста на фоне страницы", async () => {
    await open();
    const plan = within(await screen.findByTestId("study-csca-plan"));
    expect(plan.getByText("План до экзамена")).toBeTruthy();
    expect(screen.getByTestId("study-csca-stage")).toHaveTextContent("Модуль 2 · Функции");
    expect(plan.getByText("Пройдено 1 из 28")).toBeTruthy();
    expect(flat(screen.getByTestId("study-csca-plan"))).toMatchObject({ backgroundColor: lightTokens.bg, borderRadius: 14, padding: 12 });
    const bar = screen.getByTestId("study-csca-bar");
    expect(bar.props.accessibilityValue).toEqual({ min: 0, max: 28, now: 1 });
    expect(flat(screen.getByTestId("study-csca-bar-fill")).backgroundColor).toBe(lightTokens.text);
  });

  it("«Продолжить» (красная) ведёт к следующему шагу раздела, «Повторить ошибки» - к ошибкам", async () => {
    await open();
    const next = await screen.findByTestId("study-csca-continue");
    expect(next).toHaveTextContent("Продолжить");
    expect(flat(next).backgroundColor).toBe(lightTokens.accent);
    await fireEvent.press(next);
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/csca/lesson/[lessonId]", params: { lessonId: NEXT_LESSON } });
    await fireEvent.press(screen.getByTestId("study-csca-review"));
    expect(router.navigate).toHaveBeenCalledWith("/csca/review");
    expect(screen.getByTestId("study-csca-review")).toHaveTextContent("Повторить ошибки");
  });

  it("шагов нет: этап - «Опубликованные уроки пройдены», «Продолжить» открывает «Занятия»", async () => {
    await open("CN", { learning_track_home_v1: cscaHome((raw) => (raw.nextStep = null)) });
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
    const orvis = within(screen.getByTestId("study-test-orvis92"));
    expect(screen.getByTestId("study-test-status-orvis92")).toHaveTextContent("Завершён");
    expect(flat(screen.getByTestId("study-test-status-orvis92")).color).toBe(lightTokens.ok);
    expect(orvis.getByText("Открыть результат")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("study-test-english36"));
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/tests/[key]", params: { key: "english36" } });
    await fireEvent.press(screen.getByTestId("study-test-orvis92"));
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/tests/[key]", params: { key: "orvis92", attempt: OTHER_ATTEMPT_ID } });
  });

  it("новый тест: «Не начат» и «Начать»; читалка слышит название, состояние и действие одной строкой", async () => {
    await open("MY", { student_assessments_v1: catalogFixture("orvis92") });
    const row = screen.getByTestId("study-test-orvis92");
    expect(row.props.accessibilityLabel).toBe("Профориентация. Не начат. Начать");
    expect(row.props.accessibilityRole).toBe("button");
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
  });
});
