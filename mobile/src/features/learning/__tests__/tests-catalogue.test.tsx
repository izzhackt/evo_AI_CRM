// Каталог тестов как на сайте (G62): без лишней строки «Заданий: N», история с датой по UTC, переходы в тест и результат.
// Чтение идёт по настоящему пути приложения на поддельном транспорте; данные синтетические.
import { fireEvent, screen, within } from "@testing-library/react-native";
import { router } from "expo-router";
import { StyleSheet } from "react-native";

import { TestsScreen } from "@/features/learning/tests/TestsScreen";
import { ATTEMPT_ID, OTHER_ATTEMPT_ID, catalogFixture } from "@/test-fixtures/assessment";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { fakeTransport } from "@/test-fixtures/universities";
import { lightTokens } from "@/theme/tokens.generated";

jest.mock("expo-router", () => ({
  router: { navigate: jest.fn() },
  useRouter: () => ({ back: jest.fn(), canGoBack: () => true, navigate: jest.fn() }),
}));

beforeEach(() => jest.mocked(router.navigate).mockClear());

const attempt = (id: string, status: "draft" | "completed", extra: Record<string, unknown> = {}) => ({
  attemptId: id,
  instrumentKey: "english36",
  version: "1.0.0",
  status,
  revision: 2,
  answeredCount: status === "completed" ? 36 : 5,
  questionCount: 36,
  createdAt: "2026-11-09T09:00:00+00:00",
  updatedAt: "2026-11-09T22:05:00+00:00",
  completedAt: status === "completed" ? "2026-11-09T22:05:00+00:00" : null,
  ...extra,
});

describe("каталог тестов", () => {
  it("корень раздела: строка «‹ Учёба» над заголовком ведёт в «Учёбу» (то же место, что «Назад» Android; `shell/sections.ts`)", async () => {
    const { transport } = fakeTransport({ student_assessments_v1: catalogFixture("english36", {}) });
    await renderPortal(<TestsScreen />, testApi(transport));
    const back = await screen.findByTestId("tests-back");
    expect(back).toHaveAccessibleName("Назад: Учёба");
    await fireEvent.press(back);
    expect(router.navigate).toHaveBeenCalledWith("/study");
  });

  it("карточка: состояние, описание и кнопки, без «Можно прерваться…»; строки «Заданий: N» нет (сайт её не показывает)", async () => {
    const { transport } = fakeTransport({ student_assessments_v1: catalogFixture("english36", { draft: ATTEMPT_ID, attempts: [attempt(ATTEMPT_ID, "draft")] }) });
    await renderPortal(<TestsScreen />, testApi(transport));
    expect(await screen.findByText("В процессе · 5 из 36")).toBeTruthy();
    expect(screen.getByText("Описание теста")).toBeTruthy();
    // «Можно прерваться и вернуться позже» на карточке нет (замечание владельца 01.12.2026: без поясняющих текстов)
    expect(screen.queryByText("Можно прерваться и вернуться позже")).toBeNull();
    expect(screen.queryByText(/Заданий:/)).toBeNull();
    await fireEvent.press(screen.getByTestId("assessment-continue-english36"));
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/tests/[key]", params: { key: "english36" } });
  });

  it("история: дата завершения по UTC (22:05 UTC 9 ноября остаётся 9 ноября), вход в результат нужной попытки", async () => {
    const done = attempt(OTHER_ATTEMPT_ID, "completed");
    const { transport } = fakeTransport({ student_assessments_v1: catalogFixture("english36", { completed: OTHER_ATTEMPT_ID, attempts: [done] }) });
    await renderPortal(<TestsScreen />, testApi(transport));
    expect(await screen.findByText("9 нояб. 2026 г.")).toBeTruthy();
    expect(screen.getAllByText("Английский").length).toBeGreaterThanOrEqual(2); // карточка и строка истории
    // Поясняющей строки сайта под «Историей» нет (замечание владельца 01.12.2026: заголовки, данные и кнопки).
    expect(screen.queryByText("Новая попытка не заменяет прошлый результат.")).toBeNull();
    await fireEvent.press(screen.getByTestId(`history-${OTHER_ATTEMPT_ID}`));
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/tests/[key]", params: { key: "english36", attempt: OTHER_ATTEMPT_ID } });
  });

  it("завершённых попыток нет: раздела «История» нет, строки «Здесь появятся завершённые попытки» тоже (замечание владельца 01.12.2026)", async () => {
    const { transport } = fakeTransport({ student_assessments_v1: catalogFixture("orvis92") });
    await renderPortal(<TestsScreen />, testApi(transport));
    expect(await screen.findByText("Не начат")).toBeTruthy();
    expect(screen.queryByTestId("tests-history")).toBeNull();
    expect(screen.queryByText("История")).toBeNull();
    expect(screen.queryByText("Здесь появятся завершённые попытки.")).toBeNull();
  });
});

describe("каталог тестов: новый вид (30.11.2026)", () => {
  const fill = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID).props.style).backgroundColor;

  it("начатый после завершённого: чип «В процессе», полоса ответов, одна красная «Продолжить» и строка «Открыть результат»", async () => {
    const attempts = [attempt(ATTEMPT_ID, "draft"), attempt(OTHER_ATTEMPT_ID, "completed")];
    const { transport } = fakeTransport({ student_assessments_v1: catalogFixture("english36", { draft: ATTEMPT_ID, completed: OTHER_ATTEMPT_ID, attempts }) });
    await renderPortal(<TestsScreen />, testApi(transport));
    expect(await screen.findByTestId("tests-state-english36")).toHaveTextContent("В процессе · 5 из 36");
    const bar = screen.getByTestId("tests-progress-english36");
    expect(bar.props.accessibilityLabel).toBe("Прогресс: 5 из 36");
    expect(bar.props.accessibilityValue).toEqual({ min: 0, max: 36, now: 5 });
    // Красная только главная кнопка; второе действие - строка-переход без заливки цветом действия, «Пройти заново» нет.
    expect(fill("assessment-continue-english36")).toBe(lightTokens.accent);
    expect(fill("assessment-result-english36")).not.toBe(lightTokens.accent);
    expect(screen.queryByTestId("assessment-start-english36")).toBeNull();
    await fireEvent.press(screen.getByTestId("assessment-result-english36"));
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/tests/[key]", params: { key: "english36", attempt: OTHER_ATTEMPT_ID } });
  });

  it("завершённый: чип «Завершён», «Открыть результат» главной кнопкой, «Пройти заново» строкой, полосы нет", async () => {
    const done = attempt(OTHER_ATTEMPT_ID, "completed", { instrumentKey: "orvis92", answeredCount: 92, questionCount: 92 });
    const { transport } = fakeTransport({ student_assessments_v1: catalogFixture("orvis92", { completed: OTHER_ATTEMPT_ID, attempts: [done] }) });
    await renderPortal(<TestsScreen />, testApi(transport));
    expect(await screen.findByTestId("tests-state-orvis92")).toHaveTextContent("Завершён");
    expect(screen.getByTestId("assessment-result-orvis92")).toHaveTextContent("Открыть результат");
    expect(fill("assessment-result-orvis92")).toBe(lightTokens.accent);
    expect(screen.getByTestId("assessment-start-orvis92")).toHaveTextContent("Пройти заново");
    expect(fill("assessment-start-orvis92")).not.toBe(lightTokens.accent);
    expect(screen.queryByTestId("tests-progress-orvis92")).toBeNull();
    await fireEvent.press(screen.getByTestId("assessment-start-orvis92"));
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/tests/[key]", params: { key: "orvis92" } });
  });

  it("«История»: счётчик попыток у заголовка, строка - переход, читалка слышит тест, дату и действие без двойной точки", async () => {
    const done = attempt(OTHER_ATTEMPT_ID, "completed");
    const { transport } = fakeTransport({ student_assessments_v1: catalogFixture("english36", { completed: OTHER_ATTEMPT_ID, attempts: [done] }) });
    await renderPortal(<TestsScreen />, testApi(transport));
    const history = within(await screen.findByTestId("tests-history"));
    expect(history.getByRole("header", { name: "История" })).toBeTruthy();
    expect(history.getByText("1")).toBeTruthy();
    const row = screen.getByTestId(`history-${OTHER_ATTEMPT_ID}`);
    expect(row.props.accessibilityRole).toBe("button");
    expect(row.props.accessibilityLabel).toBe("Английский. 9 нояб. 2026 г. Открыть результат");
  });

  it("каталог пуст: «Тесты готовятся» без поясняющей строки и без «Истории»", async () => {
    const { transport } = fakeTransport({ student_assessments_v1: { instruments: [], attempts: [] } });
    await renderPortal(<TestsScreen />, testApi(transport));
    expect(await screen.findByText("Тесты готовятся")).toBeTruthy();
    expect(screen.queryByText(/Когда проверенные задания будут опубликованы/)).toBeNull();
    expect(screen.queryByTestId("tests-history")).toBeNull();
  });
});

// Одна красная кнопка на экране «Тесты» (дизайн-проверка #1634, P3-1; правило `hub/controls`: одна красная на экран, на «Учёбе» те же тесты
// серой пилюлей). Красная - у теста, который студенту делать дальше: начатого, а если начатых нет, первого не начатого; у остальных то же
// действие серой пилюлей, которая так же ведёт в тест.
describe("каталог тестов: одна красная кнопка на экран (P3-1)", () => {
  type Opts = Parameters<typeof catalogFixture>[1];
  const ENGLISH_DRAFT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
  const ORVIS_DRAFT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
  const ENGLISH_DONE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
  const ORVIS_DONE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
  /** Каталог из двух тестов (английский и интересы) в порядке каталога; попытки передаёт тест. */
  const both = (english: Opts, orvis: Opts, attempts: unknown[] = []) => ({
    instruments: [catalogFixture("english36", english).instruments[0], catalogFixture("orvis92", orvis).instruments[0]],
    attempts,
  });
  const background = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID).props.style).backgroundColor;
  /** Кнопки экрана с заливкой цвета действия. */
  const redButtons = () => screen.getAllByRole("button").filter((button) => StyleSheet.flatten(button.props.style)?.backgroundColor === lightTokens.accent);
  const open = async (catalog: unknown) => {
    const { transport } = fakeTransport({ student_assessments_v1: catalog });
    await renderPortal(<TestsScreen />, testApi(transport));
    await screen.findByTestId("tests-card-english36");
  };

  it("оба не начаты: «Начать» красная у первого, у второго серая пилюля, и она так же открывает тест", async () => {
    await open(both({}, {}));
    expect(redButtons()).toHaveLength(1);
    expect(background("assessment-start-english36")).toBe(lightTokens.accent);
    expect(background("assessment-start-orvis92")).toBe(lightTokens.bg);
    expect(screen.getByTestId("assessment-start-orvis92")).toHaveTextContent("Начать");
    await fireEvent.press(screen.getByTestId("assessment-start-orvis92"));
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/tests/[key]", params: { key: "orvis92" } });
  });

  it("первый завершён, второй не начат: красная «Начать» у второго, «Открыть результат» первого серая, «Пройти заново» строкой", async () => {
    await open(both({ completed: ENGLISH_DONE }, {}, [attempt(ENGLISH_DONE, "completed")]));
    expect(redButtons()).toHaveLength(1);
    expect(background("assessment-start-orvis92")).toBe(lightTokens.accent);
    expect(background("assessment-result-english36")).toBe(lightTokens.bg);
    expect(screen.getByTestId("assessment-start-english36")).toHaveTextContent("Пройти заново");
    await fireEvent.press(screen.getByTestId("assessment-result-english36"));
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/tests/[key]", params: { key: "english36", attempt: ENGLISH_DONE } });
  });

  it("первый не начат, второй начат: красная «Продолжить» у начатого, а не у первого по списку", async () => {
    const draft = attempt(ORVIS_DRAFT, "draft", { instrumentKey: "orvis92", answeredCount: 7, questionCount: 92 });
    await open(both({}, { draft: ORVIS_DRAFT }, [draft]));
    expect(redButtons()).toHaveLength(1);
    expect(background("assessment-continue-orvis92")).toBe(lightTokens.accent);
    expect(background("assessment-start-english36")).toBe(lightTokens.bg);
  });

  it("оба начаты: красная «Продолжить» у первого, у второго серая", async () => {
    await open(both({ draft: ENGLISH_DRAFT }, { draft: ORVIS_DRAFT }, [attempt(ENGLISH_DRAFT, "draft"), attempt(ORVIS_DRAFT, "draft", { instrumentKey: "orvis92", questionCount: 92 })]));
    expect(redButtons()).toHaveLength(1);
    expect(background("assessment-continue-english36")).toBe(lightTokens.accent);
    expect(background("assessment-continue-orvis92")).toBe(lightTokens.bg);
  });

  it("оба завершены: красная «Открыть результат» только у первого", async () => {
    await open(both({ completed: ENGLISH_DONE }, { completed: ORVIS_DONE }, [attempt(ENGLISH_DONE, "completed"), attempt(ORVIS_DONE, "completed", { instrumentKey: "orvis92", answeredCount: 92, questionCount: 92 })]));
    expect(redButtons()).toHaveLength(1);
    expect(background("assessment-result-english36")).toBe(lightTokens.accent);
    expect(background("assessment-result-orvis92")).toBe(lightTokens.bg);
  });
});
