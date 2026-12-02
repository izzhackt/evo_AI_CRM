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
    const { transport } = fakeTransport({ student_assessments_v1: catalogFixture("english36") });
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
    const done = attempt(OTHER_ATTEMPT_ID, "completed");
    const { transport } = fakeTransport({ student_assessments_v1: catalogFixture("english36", { completed: OTHER_ATTEMPT_ID, attempts: [done] }) });
    await renderPortal(<TestsScreen />, testApi(transport));
    expect(await screen.findByTestId("tests-state-english36")).toHaveTextContent("Завершён");
    expect(screen.getByTestId("assessment-result-english36")).toHaveTextContent("Открыть результат");
    expect(fill("assessment-result-english36")).toBe(lightTokens.accent);
    expect(screen.getByTestId("assessment-start-english36")).toHaveTextContent("Пройти заново");
    expect(fill("assessment-start-english36")).not.toBe(lightTokens.accent);
    expect(screen.queryByTestId("tests-progress-english36")).toBeNull();
    await fireEvent.press(screen.getByTestId("assessment-start-english36"));
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/tests/[key]", params: { key: "english36" } });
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

// Профориентации в списках «Тестов» нет: тест интересов ORVIS в приложении только в «Профессиях» (замечание владельца 02.12.2026, на вопрос
// об «Все тесты» он ответил «да, исправь это» 03.12.2026; `tests/catalog-visibility.ts`). Каталог с сервера по-прежнему содержит оба теста
// (его читают «Профессии»): скрыт только список. Одна красная кнопка на экране (дизайн-проверка #1634, P3-1) теперь у единственного теста.
describe("каталог тестов: профориентации нет, она только в «Профессиях»", () => {
  type Opts = Parameters<typeof catalogFixture>[1];
  const ENGLISH_DONE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
  const ORVIS_DRAFT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
  const ORVIS_DONE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
  const orvisAttempt = (id: string, status: "draft" | "completed") => attempt(id, status, { instrumentKey: "orvis92", answeredCount: status === "completed" ? 92 : 7, questionCount: 92 });
  /** Каталог из двух тестов (английский и интересы) в порядке каталога; попытки передаёт тест. */
  const both = (english: Opts, orvis: Opts, attempts: unknown[] = []) => ({
    instruments: [catalogFixture("english36", english).instruments[0], catalogFixture("orvis92", orvis).instruments[0]],
    attempts,
  });
  const background = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID).props.style).backgroundColor;
  /** Кнопки экрана с заливкой цвета действия. */
  const redButtons = () => screen.getAllByRole("button").filter((button) => StyleSheet.flatten(button.props.style)?.backgroundColor === lightTokens.accent);

  it("в каталоге оба теста, оба не начаты: карточки и кнопок профориентации нет, красная «Начать» одна - у английского", async () => {
    const { transport } = fakeTransport({ student_assessments_v1: both({}, {}) });
    await renderPortal(<TestsScreen />, testApi(transport));
    await screen.findByTestId("tests-card-english36");
    expect(screen.queryByTestId("tests-card-orvis92")).toBeNull();
    expect(screen.queryByTestId("assessment-start-orvis92")).toBeNull();
    expect(screen.queryByText("Профориентация")).toBeNull();
    expect(redButtons()).toHaveLength(1);
    expect(background("assessment-start-english36")).toBe(lightTokens.accent);
  });

  it("начатая и завершённая профориентация не показывается и не попадает в «Историю»: в ней только английский, красная кнопка у английского", async () => {
    const attempts = [attempt(ENGLISH_DONE, "completed"), orvisAttempt(ORVIS_DRAFT, "draft"), orvisAttempt(ORVIS_DONE, "completed")];
    const { transport } = fakeTransport({ student_assessments_v1: both({ completed: ENGLISH_DONE }, { draft: ORVIS_DRAFT, completed: ORVIS_DONE }, attempts) });
    await renderPortal(<TestsScreen />, testApi(transport));
    await screen.findByTestId("tests-card-english36");
    expect(screen.queryByTestId("tests-card-orvis92")).toBeNull();
    expect(screen.queryByTestId("assessment-continue-orvis92")).toBeNull();
    expect(screen.queryByTestId("assessment-result-orvis92")).toBeNull();
    expect(screen.queryByTestId(`history-${ORVIS_DONE}`)).toBeNull();
    const history = within(screen.getByTestId("tests-history"));
    expect(history.getByText("1")).toBeTruthy();
    expect(screen.getByTestId(`history-${ENGLISH_DONE}`)).toBeTruthy();
    expect(redButtons()).toHaveLength(1);
    expect(background("assessment-result-english36")).toBe(lightTokens.accent);
  });

  it("в каталоге только профориентация: «Тесты готовятся», ни карточки, ни «Истории» (даже при завершённой попытке)", async () => {
    const { transport } = fakeTransport({ student_assessments_v1: catalogFixture("orvis92", { completed: ORVIS_DONE, attempts: [orvisAttempt(ORVIS_DONE, "completed")] }) });
    await renderPortal(<TestsScreen />, testApi(transport));
    expect(await screen.findByText("Тесты готовятся")).toBeTruthy();
    expect(screen.queryByTestId("tests-card-orvis92")).toBeNull();
    expect(screen.queryByTestId("tests-history")).toBeNull();
  });
});
