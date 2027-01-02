// Главная CSCA как на вебе: вкладки «Занятия» (по умолчанию) и «Об экзамене», главный шаг с одной кнопкой, две строки под ним,
// путь к экзамену с модулями-аккордеонами; календарь сессий и вопросы на «Об экзамене»; подпись фото с автором и лицензией.
// Экран идёт по настоящему пути приложения (RPC-слой, разборщики веба) на поддельном транспорте; данные синтетические.
import { readFileSync } from "node:fs";
import path from "node:path";

import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { router } from "expo-router";
import { Linking, ScrollView } from "react-native";

import { getPortalStrings } from "@web/lib/portal/i18n";

import { CscaHomeScreen } from "@/features/learning/csca/CscaHomeScreen";
import { CSCA_SUBJECT_STORAGE_KEY } from "@/features/learning/csca/subject-choice";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { failure, fakeTransport } from "@/test-fixtures/universities";

// Параметры маршрута как внешнее хранилище: тест меняет `?view=` у открытого экрана, как это делает новая ссылка.
let mockSnapshot: { view?: string; step?: string } = {};
// Навигация этого экрана: ей главная убирает параметр `step`, открыв шаг.
const mockNavigation = { setParams: jest.fn() };
const mockListeners = new Set<() => void>();
const setView = (view?: string) => {
  mockSnapshot = view === undefined ? {} : { view };
  mockListeners.forEach((listener) => listener());
};
jest.mock("expo-router", () => ({
  router: { navigate: jest.fn(), setParams: jest.fn(), push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() },
  useLocalSearchParams: () =>
    jest.requireActual<typeof import("react")>("react").useSyncExternalStore(
      (listener: () => void) => {
        mockListeners.add(listener);
        return () => mockListeners.delete(listener);
      },
      () => mockSnapshot,
    ),
  useRouter: () => ({ back: jest.fn(), canGoBack: () => true, navigate: jest.fn() }),
  useNavigation: () => mockNavigation,
}));

const fx = (name: string) => JSON.parse(readFileSync(path.join(__dirname, "../../../test-fixtures/csca", `${name}.json`), "utf8"));
const homeAfter = (change: (raw: Record<string, any>) => void = () => undefined) => {
  const raw = fx("csca_home_after");
  change(raw);
  return raw;
};

// Ученик после диагностики и урока; начатый пробный тест снят, чтобы главным был обычный следующий шаг.
const homeNext = (change: (raw: Record<string, any>) => void = () => undefined) =>
  homeAfter((raw) => {
    for (const item of raw.tests) item.draft = null;
    change(raw);
  });

async function open(home: unknown = homeAfter(), extra: Record<string, unknown> = {}, lang: "ru" | "ky" = "ru") {
  const { transport, calls } = fakeTransport({ learning_track_home_v1: home, ...extra });
  const view = await renderPortal(<CscaHomeScreen />, testApi(transport), lang);
  return { ...view, calls };
}

beforeEach(async () => {
  await AsyncStorage.clear();
  setView(undefined);
  jest.mocked(router.navigate).mockClear();
  jest.mocked(router.setParams).mockClear();
  mockNavigation.setParams.mockClear();
});

describe("вкладки: как на вебе", () => {
  it("корень раздела: строка «‹ Учёба» над заголовком ведёт в «Учёбу» (то же место, что «Назад» Android; `shell/sections.ts`)", async () => {
    await open();
    const back = await screen.findByTestId("csca-back");
    expect(back).toHaveAccessibleName("Назад: Учёба");
    await fireEvent.press(back);
    expect(router.navigate).toHaveBeenCalledWith("/study");
  });

  it("без параметра открыты «Занятия», выбор вкладки не запоминается", async () => {
    await open();
    expect(await screen.findByTestId("csca-lessons")).toBeTruthy();
    expect(screen.queryByTestId("csca-overview")).toBeNull();
    expect(screen.getByTestId("csca-tab-lessons").props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByTestId("csca-tab-about").props.accessibilityState).toMatchObject({ selected: false });
    // Группа вкладок названа для читалки, роль вкладок.
    expect(screen.getByTestId("csca-tab-group").props.accessibilityRole).toBe("tablist");
    expect(screen.getByTestId("csca-tab-group").props.accessibilityLabel).toBe("Разделы CSCA");
  });

  it("заголовок «CSCA» с полным названием экзамена, «Занятия» первая вкладка", async () => {
    await open();
    expect(await screen.findByTestId("title-csca")).toHaveTextContent("CSCA");
    expect(screen.getByText("China Scholastic Competency Assessment")).toBeTruthy();
    const order = screen.getByTestId("csca-tab-group").children.map((child) => (typeof child === "object" && "props" in child ? (child.props as { testID?: string }).testID : null));
    expect(order).toEqual(["csca-tab-lessons", "csca-tab-about"]);
  });

  it("?view=about открывает «Об экзамене»; прежняя ссылка ?view=lessons и незнакомое значение - «Занятия»", async () => {
    setView("about");
    await open();
    expect(await screen.findByTestId("csca-overview")).toBeTruthy();
    expect(screen.queryByTestId("csca-lessons")).toBeNull();
    expect(screen.getByTestId("csca-tab-about").props.accessibilityState).toMatchObject({ selected: true });
    await act(async () => setView("lessons"));
    expect(await screen.findByTestId("csca-lessons")).toBeTruthy();
    await act(async () => setView("unknown"));
    expect(screen.getByTestId("csca-lessons")).toBeTruthy();
  });

  it("нажатие на вкладку открывает её и повторяет в параметре, чтобы следующая ссылка «К темам» меняла значение", async () => {
    await open();
    await screen.findByTestId("csca-lessons");
    await fireEvent.press(screen.getByTestId("csca-tab-about"));
    expect(await screen.findByTestId("csca-overview")).toBeTruthy();
    expect(router.setParams).toHaveBeenLastCalledWith({ view: "about" });
    await fireEvent.press(screen.getByTestId("csca-tab-lessons"));
    expect(await screen.findByTestId("csca-lessons")).toBeTruthy();
    expect(router.setParams).toHaveBeenLastCalledWith({ view: "lessons" });
  });

  it("другая вкладка читается с начала: прокрутка возвращается к нулю; та же вкладка прокрутку не трогает", async () => {
    const scrollTo = ScrollView.prototype.scrollTo as unknown as jest.Mock;
    scrollTo.mockClear();
    await open();
    await screen.findByTestId("csca-lessons");
    await fireEvent.press(screen.getByTestId("csca-tab-about"));
    expect(scrollTo.mock.calls).toEqual([[{ y: 0, animated: false }]]);
    await fireEvent.press(screen.getByTestId("csca-tab-about"));
    expect(scrollTo).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId("csca-tab-lessons"));
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });

  it("новая ссылка на открытый раздел с другой вкладкой тоже читается с начала; ссылка, не менявшая вкладку, прокрутку не трогает", async () => {
    const scrollTo = ScrollView.prototype.scrollTo as unknown as jest.Mock;
    scrollTo.mockClear();
    await open();
    await screen.findByTestId("csca-lessons");
    // Другое значение параметра, но вкладка та же «Занятия»: сбрасывать нечего.
    await act(async () => setView("unknown"));
    expect(scrollTo).not.toHaveBeenCalled();
    await act(async () => setView("about"));
    expect(await screen.findByTestId("csca-overview")).toBeTruthy();
    expect(scrollTo.mock.calls).toEqual([[{ y: 0, animated: false }]]);
    // И обратно: ссылка без параметра возвращает «Занятия» и тоже с начала.
    await act(async () => setView(undefined));
    expect(await screen.findByTestId("csca-lessons")).toBeTruthy();
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });

  it("внизу обеих вкладок: оговорка об оценке EVO, программа экзамена и лицензии", async () => {
    setView("about");
    await open();
    await screen.findByTestId("csca-overview");
    const footer = () => within(screen.getByTestId("csca-footer"));
    expect(footer().getByText(getPortalStrings("csca", "ru").ownWork)).toBeTruthy();
    await waitFor(() => expect(footer().getByTestId("syllabus-link")).toBeTruthy());
    expect(footer().getByTestId("licenses-open")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("csca-tab-lessons"));
    await screen.findByTestId("csca-lessons");
    expect(footer().getByTestId("syllabus-link")).toBeTruthy();
    // Ни вводной строки под заголовком, ни «Сейчас в EVO математика»: веб их убрал.
    expect(screen.queryByText(/Уроки, практика и тесты на время по программе/)).toBeNull();
    expect(screen.queryByText(/Сейчас в EVO математика/)).toBeNull();
  });
});

describe("«Занятия»: главный шаг", () => {
  it("урок дня: заголовок одной фразой, значки и красная кнопка «Продолжить», пояснения нет", async () => {
    await open(homeNext());
    const title = await screen.findByTestId("next-step-title");
    expect(title.props.accessibilityRole).toBe("header");
    expect(title.props.accessibilityLabel).toBe("Урок дня: Показательная и логарифмическая функции");
    expect(within(title).getByText("Урок дня")).toBeTruthy();
    expect(screen.queryByTestId("next-step-why")).toBeNull();
    const meta = within(screen.getByTestId("next-step-meta"));
    for (const entry of ["Практика", "5 мин", "Заданий: 3"]) expect(meta.getByText(entry)).toBeTruthy();
    const action = screen.getByTestId("next-step-action");
    expect(action).toHaveTextContent("Продолжить");
    await fireEvent.press(action);
    // С якорем: шаг открывают и из «Учёбы», под уроком должна лежать главная CSCA.
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/csca/lesson/[lessonId]", params: { lessonId: "22f0395c-b56d-5da0-8667-adec8f92a4e2" } }, { withAnchor: true });
  });

  it("переход с «Главной» с параметром `step`: шаг открывается поверх главной раздела, параметр сразу убирается", async () => {
    mockSnapshot = { step: "lesson:22f0395c-b56d-5da0-8667-adec8f92a4e2" };
    await open(homeNext());
    await waitFor(() => expect(router.navigate).toHaveBeenCalledWith({ pathname: "/csca/lesson/[lessonId]", params: { lessonId: "22f0395c-b56d-5da0-8667-adec8f92a4e2" } }, { withAnchor: true }));
    expect(router.navigate).toHaveBeenCalledTimes(1);
    expect(mockNavigation.setParams).toHaveBeenCalledWith({ step: undefined });
  });

  it("новый ученик: сначала диагностика с «Начать», под кнопкой ссылка на первый урок", async () => {
    await open(fx("csca_home_fresh"));
    const title = await screen.findByTestId("next-step-title");
    expect(title.props.accessibilityLabel).toBe("Сначала: Диагностика");
    expect(screen.getByTestId("next-step-why")).toBeTruthy();
    expect(screen.getByTestId("next-step-action")).toHaveTextContent("Начать");
    await fireEvent.press(screen.getByTestId("next-step-skip"));
    expect(router.navigate).toHaveBeenLastCalledWith({ pathname: "/csca/lesson/[lessonId]", params: { lessonId: expect.any(String) } }, { withAnchor: true });
    // Ошибок ещё нет: строки повторения нет.
    expect(screen.queryByTestId("quick-review")).toBeNull();
  });

  it("идущий тест на время главнее урока, и второй кнопки у него в пути нет", async () => {
    await open();
    expect((await screen.findByTestId("next-step-title")).props.accessibilityLabel).toContain("Тест идёт: ");
    expect(screen.getByTestId("next-step-action")).toHaveTextContent("Продолжить тест");
    expect(screen.queryByTestId("test-open-csca-math-mock-1")).toBeNull();
    expect(screen.getByTestId("test-open-csca-math-diagnostic-1")).toHaveTextContent("Пройти ещё раз");
  });

  it("всё опубликованное пройдено: подсказка словами и повторение ошибок вместо кнопки", async () => {
    await open(homeAfter((raw) => {
      raw.nextStep = null;
      for (const item of raw.tests) {
        item.draft = null;
        item.lastResult = item.lastResult ?? { attemptId: "71b33fd0-e89b-4102-8374-182354aa8882", completion: "submitted", completedAt: raw.serverNow, itemsTotal: 6, answeredCount: 6, correctCount: 4, correctShare: 0.67 };
      }
    }));
    expect((await screen.findByTestId("next-step-title")).props.accessibilityLabel).toBe("Опубликованные уроки пройдены");
    expect(screen.getByTestId("next-step-why")).toHaveTextContent("Вернитесь к ошибкам или пройдите пробный тест.");
    expect(screen.queryByTestId("next-step-action")).toBeNull();
    await fireEvent.press(screen.getByTestId("next-step-review"));
    expect(router.navigate).toHaveBeenLastCalledWith("/csca/review", { withAnchor: true });
  });

  it("две строки под кнопкой: ошибки ведут к повторению, «До экзамена» - к сессиям", async () => {
    await open();
    const review = await screen.findByTestId("quick-review");
    expect(review.props.accessibilityLabel).toBe("Ошибки. К повторению сегодня: 0");
    expect(screen.getByTestId("quick-exam").props.accessibilityLabel).toBe("До экзамена: 29 дней. 14 и 15 ноября 2026 г.");
    await fireEvent.press(review);
    expect(router.navigate).toHaveBeenLastCalledWith("/csca/review");
  });

  it("строка экзамена открывает «Об экзамене» к блоку сессий", async () => {
    await open();
    await fireEvent.press(await screen.findByTestId("quick-exam"));
    expect(await screen.findByTestId("csca-overview")).toBeTruthy();
    expect(router.setParams).toHaveBeenLastCalledWith({ view: "about" });
    expect(await screen.findByTestId("sessions-block")).toBeTruthy();
  });

  it("строка экзамена после перехода прокручивает к блоку сессий по местам блоков, один раз", async () => {
    const scrollTo = ScrollView.prototype.scrollTo as unknown as jest.Mock;
    scrollTo.mockClear();
    await open();
    await fireEvent.press(await screen.findByTestId("quick-exam"));
    await screen.findByTestId("sessions-block");
    // Экран сообщает места блоков: корень 16, вкладка 120 внутри него, календарь 300 внутри вкладки.
    const at = (y: number) => ({ nativeEvent: { layout: { x: 0, y, width: 358, height: 100 } } });
    await fireEvent(screen.getByTestId("csca-screen"), "layout", at(16));
    await fireEvent(screen.getByTestId("csca-about"), "layout", at(120));
    await fireEvent(screen.getByTestId("sessions-block"), "layout", at(300));
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ y: 16 + 120 + 300 - 8, animated: true }));
    // Два вызова: смена вкладки читается с начала, затем прокрутка к блоку сессий.
    expect(scrollTo.mock.calls).toEqual([[{ y: 0, animated: false }], [{ y: 16 + 120 + 300 - 8, animated: true }]]);
    // Повторное сообщение о месте блока (поворот, подгрузка) экран не прокручивает.
    await fireEvent(screen.getByTestId("sessions-block"), "layout", at(310));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });

  it("без сессий впереди строки экзамена нет", async () => {
    await open(homeAfter((raw) => (raw.sessions = [])));
    await screen.findByTestId("quick-review");
    expect(screen.queryByTestId("quick-exam")).toBeNull();
  });
});

describe("«Занятия»: путь к экзамену", () => {
  it("диагностика, модули и пробный тест; модуль урока дня раскрыт и помечен «Вы здесь», остальные свёрнуты", async () => {
    await open(homeNext());
    const path = within(await screen.findByTestId("csca-path"));
    expect(path.getByText("Путь к экзамену")).toBeTruthy();
    expect(screen.getByTestId("path-progress")).toHaveTextContent("Пройдено тем: 1 из 28");
    for (const id of ["stage-csca-math-diagnostic-1", "module-1", "module-2", "module-3", "module-4", "stage-csca-math-mock-1"]) expect(path.getByTestId(id)).toBeTruthy();
    expect(screen.getByTestId("module-toggle-2").props.accessibilityState).toMatchObject({ expanded: true });
    expect(screen.getByTestId("module-toggle-3").props.accessibilityState).toMatchObject({ expanded: false });
    expect(within(screen.getByTestId("module-2")).getByText("Вы здесь")).toBeTruthy();
    expect(screen.getAllByText("Вы здесь")).toHaveLength(1);
    expect(screen.getByLabelText("Пройдено")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("module-toggle-3"));
    expect(screen.getByTestId("topic-m3-line-circle")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("path-map"));
    expect(router.navigate).toHaveBeenLastCalledWith("/csca/progress");
  });

  it("тема одной строкой: слово состояния и кнопки урока и практики с минутами и отметкой", async () => {
    await open(homeNext());
    const topic = within(await screen.findByTestId("topic-m2-exp-log"));
    expect(topic.getByText("Пробел")).toBeTruthy();
    const lesson = screen.getByTestId("lesson-csca-math-m2-exp-log-l1");
    expect(lesson).toHaveTextContent(/^Урок/);
    expect(lesson).toHaveTextContent(/15 мин · Пройден$/);
    await fireEvent.press(screen.getByTestId("lesson-csca-math-m2-exp-log-p1"));
    expect(router.navigate).toHaveBeenLastCalledWith({ pathname: "/csca/lesson/[lessonId]", params: { lessonId: "22f0395c-b56d-5da0-8667-adec8f92a4e2" } });
  });

  it("тест в пути: разбор прошлой попытки по дню Бишкека и повтор", async () => {
    await open(homeNext((raw) => (raw.tests[0].lastResult.completedAt = "2026-10-16T18:30:00+00:00")));
    const last = await screen.findByTestId("test-last-csca-math-diagnostic-1");
    expect(last).toHaveTextContent("17 октября: верно 0 из 3");
    await fireEvent.press(last);
    expect(router.navigate).toHaveBeenLastCalledWith({ pathname: "/csca/test/[formId]", params: { formId: "1d2696aa-39b5-5b89-8f3e-e645a1b61dc2", attempt: "94c6025a-01d2-4d16-a9ee-ee0466ae6495" } });
    await fireEvent.press(screen.getByTestId("test-open-csca-math-diagnostic-1"));
    expect(router.navigate).toHaveBeenLastCalledWith({ pathname: "/csca/test/[formId]", params: { formId: "1d2696aa-39b5-5b89-8f3e-e645a1b61dc2" } });
  });

  it("темы без уроков одной строкой внутри модуля, список открывается по нажатию", async () => {
    await open(homeNext());
    await screen.findByTestId("topic-m2-exp-log");
    expect(screen.getByText("Темы без уроков: 9")).toBeTruthy();
    expect(screen.queryByTestId("topic-m2-func-basics")).toBeNull();
    await fireEvent.press(screen.getByTestId("quiet-toggle-2"));
    expect(screen.getByTestId("topic-m2-func-basics")).toBeTruthy();
    expect(screen.getByTestId("quiet-toggle-2").props.accessibilityState).toMatchObject({ expanded: true });
  });

  it("сбой чтения: плашка с повтором; обзор при этом открывается и без сети", async () => {
    await open(failure("XX000", 500));
    expect(await screen.findByTestId("csca-error")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("csca-tab-about"));
    expect(await screen.findByTestId("csca-overview")).toBeTruthy();
  });

  it("нет модулей в ответе: пустое состояние", async () => {
    await open(homeAfter((raw) => {
      raw.modules = [];
      raw.topics = [];
      raw.lessons = [];
      raw.tests = [];
      raw.nextStep = null;
      raw.sessions = [];
    }));
    expect(await screen.findByText("Материалы готовятся")).toBeTruthy();
    // Пояснения под заголовком нет: заголовок уже говорит всё (владелец 01.12.2026).
    expect(screen.queryByText(/Когда проверенные уроки будут опубликованы/)).toBeNull();
    expect(screen.queryByTestId("syllabus-link")).toBeNull();
  });
});

describe("«Об экзамене»: календарь сессий на этой же вкладке", () => {
  beforeEach(() => setView("about"));

  it("три сессии на виду, остальные под «Ещё сессии: N»; без вводной подписи про источник дат (Айвар 01.12.2026)", async () => {
    await open(homeAfter((raw) => (raw.sessions[5].verifiedOn = "2026-10-20")));
    const block = within(await screen.findByTestId("sessions-block"));
    expect(block.queryByText(/Даты экзамена с csca\.cn/)).toBeNull();
    expect(block.getByText("6")).toBeTruthy();
    for (const key of ["2026-11", "2026-12", "2027-01"]) expect(screen.getByTestId(`session-${key}`)).toBeTruthy();
    expect(screen.queryByTestId("session-2027-03")).toBeNull();
    expect(block.getByText("Ещё сессии: 3")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("sessions-more"));
    for (const key of ["2027-03", "2027-04", "2027-06"]) expect(screen.getByTestId(`session-${key}`)).toBeTruthy();
  });

  it("выбранная сессия дальше третьей видна сразу", async () => {
    await open(homeAfter((raw) => (raw.targetSessionKey = "2027-04")));
    await screen.findByTestId("sessions-block");
    expect(screen.getByTestId("session-2027-04")).toBeTruthy();
    expect(screen.queryByTestId("session-2027-06")).toBeNull();
    expect(screen.getByText("Ещё сессии: 1")).toBeTruthy();
  });

  it("выбранная: «Моя сессия», дни до экзамена с этапом плана и «Сбросить»; у остальных «Готовлюсь к этой»", async () => {
    await open();
    const chosen = within(await screen.findByTestId("session-2026-11"));
    expect(chosen.getByText("Моя сессия")).toBeTruthy();
    expect(chosen.getByText("До экзамена дней: 29")).toBeTruthy();
    // 29 дней до экзамена: этап «Основа» (до 28 дней начинаются слабые места, до 7 пробные тесты).
    expect(chosen.getByText(/Основа: темы и уроки/)).toBeTruthy();
    expect(chosen.getByTestId("session-clear")).toHaveTextContent("Сбросить");
    const other = screen.getByTestId("session-choose-2026-12");
    expect(other).toHaveTextContent("Готовлюсь к этой");
    expect(other.props.accessibilityLabel).toBe("Готовлюсь к этой: 19 и 20 декабря 2026 г.");
    // Дни до экзамена показаны только у выбранной.
    expect(within(screen.getByTestId("session-2026-12")).queryByText(/До экзамена дней/)).toBeNull();
  });

  it("план выбранной сессии кончается оговоркой «Ориентир EVO, не требование экзамена» (RU и KY): этап плана не выдаётся за требование", async () => {
    await open();
    const plan = await screen.findByTestId("sessions-plan");
    expect(within(plan).getByText("Основа: темы и уроки. Ориентир EVO, не требование экзамена.")).toBeTruthy();
    expect(within(plan).getAllByText(/Ориентир EVO, не требование экзамена\.$/)).toHaveLength(1);
    await screen.unmount();
    await open(homeAfter(), {}, "ky");
    expect(within(await screen.findByTestId("sessions-plan")).getByText(/EVO багыты, экзамендин талабы эмес\.$/)).toBeTruthy();
  });

  it("окно регистрации: срок словом и ссылка на csca.cn только у открытой регистрации; неопубликованное окно не подписывается", async () => {
    const spy = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await open(homeAfter((raw) => {
      raw.today = "2026-10-16";
      raw.serverNow = "2026-10-16T10:00:00+00:00";
    }));
    const first = within(await screen.findByTestId("session-2026-11"));
    expect(first.getByText(/Регистрация до 21 октября.*21:59 \(время Бишкека\)/)).toBeTruthy();
    expect(first.getByText("закрывается через 5 дней")).toBeTruthy();
    await fireEvent.press(first.getByText("Регистрация на csca.cn"));
    expect(spy).toHaveBeenCalledWith("https://csca.cn");
    // «Окно регистрации ещё не опубликовано» не повторяется под каждой датой (Айвар 01.12.2026): строки нет
    expect(within(screen.getByTestId("session-2026-12")).queryByText("Окно регистрации ещё не опубликовано")).toBeNull();
    expect(within(screen.getByTestId("session-2026-12")).queryByText("Регистрация на csca.cn")).toBeNull();
    spy.mockRestore();
  });

  it("выбор сессии: запрос с её ключом, строка становится выбранной", async () => {
    const { calls } = await open(homeAfter(), { set_learning_target_session_v1: { targetSessionKey: "2026-12" } });
    await screen.findByTestId("sessions-block");
    await fireEvent.press(screen.getByTestId("session-choose-2026-12"));
    await waitFor(() => expect(within(screen.getByTestId("session-2026-12")).getByText("Моя сессия")).toBeTruthy());
    expect(calls.find((call) => call.name === "set_learning_target_session_v1")?.args).toEqual({ p_track: "csca-math", p_session_key: "2026-12" });
    expect(within(screen.getByTestId("session-2026-11")).queryByText("Моя сессия")).toBeNull();
  });

  it("сбой выбора: плашка, выбор прежний", async () => {
    await open(homeAfter(), { set_learning_target_session_v1: failure("XX000", 500) });
    await screen.findByTestId("sessions-block");
    await fireEvent.press(screen.getByTestId("session-choose-2026-12"));
    expect(await screen.findByTestId("sessions-error")).toBeTruthy();
    expect(within(screen.getByTestId("session-2026-11")).getByText("Моя сессия")).toBeTruthy();
  });

  it("календаря отдельным экраном больше нет, а сессий нет совсем: блока нет", async () => {
    await open(homeAfter((raw) => (raw.sessions = [])));
    await screen.findByTestId("csca-overview");
    await waitFor(() => expect(screen.queryByTestId("sessions-skeleton")).toBeNull());
    expect(screen.queryByTestId("sessions-block")).toBeNull();
  });
});

describe("«Об экзамене»: обзор", () => {
  beforeEach(() => setView("about"));

  it("вопросы свёрнуты; ответ «Когда проходит экзамен?» ведёт к блоку сессий", async () => {
    await open();
    await screen.findByTestId("sessions-block");
    const answer = "Даты сессий публикует csca.cn. Ближайшие сессии и сроки регистрации собраны на этой странице";
    expect(screen.queryByText(new RegExp(answer))).toBeNull();
    await fireEvent.press(screen.getByTestId("faq-toggle-dates"));
    expect(screen.getByText(new RegExp(answer))).toBeTruthy();
    expect(screen.getByTestId("faq-toggle-dates").props.accessibilityState).toMatchObject({ expanded: true });
    expect(screen.getByTestId("faq-sessions")).toHaveTextContent("К сессиям CSCA");
    // Нажатие не уводит на другой экран: прокрутка внутри вкладки к календарю.
    const scrollTo = ScrollView.prototype.scrollTo as unknown as jest.Mock;
    scrollTo.mockClear();
    const at = (y: number) => ({ nativeEvent: { layout: { x: 0, y, width: 358, height: 100 } } });
    await fireEvent(screen.getByTestId("csca-screen"), "layout", at(16));
    await fireEvent(screen.getByTestId("csca-about"), "layout", at(120));
    await fireEvent(screen.getByTestId("sessions-block"), "layout", at(300));
    await fireEvent.press(screen.getByTestId("faq-sessions"));
    expect(scrollTo).toHaveBeenCalledWith({ y: 428, animated: true });
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("без календаря (сеть недоступна) ответ про даты короткий, без ссылки", async () => {
    await open(failure("XX000", 500));
    await screen.findByTestId("csca-overview");
    await waitFor(() => expect(screen.queryByTestId("sessions-skeleton")).toBeNull());
    await fireEvent.press(screen.getByTestId("faq-toggle-dates"));
    expect(screen.getByText("Даты сессий и сроки регистрации публикует csca.cn.")).toBeTruthy();
    expect(screen.queryByTestId("faq-sessions")).toBeNull();
  });

  it("предметы: английское название и название на языке студента, общие факты группы один раз", async () => {
    await open();
    await screen.findByTestId("csca-overview");
    expect(screen.getByText("Professional Chinese")).toBeTruthy();
    expect(screen.getByText("профессиональный китайский")).toBeTruthy();
    expect(screen.getByText("Fundamental Subjects")).toBeTruthy();
    expect(screen.getByTestId("group-facts-fundamental-subjects")).toBeTruthy();
  });

  it("стоимость таблицей: заголовок столбцов и суммы", async () => {
    await open();
    await screen.findByTestId("csca-overview");
    expect(screen.getByText("Число предметов")).toBeTruthy();
    expect(screen.getByText("Взнос, CNY")).toBeTruthy();
    expect(within(screen.getByTestId("fee-one")).getByText("450")).toBeTruthy();
    expect(within(screen.getByTestId("fee-two-or-more")).getByText("700")).toBeTruthy();
  });

  it("сводки «Нужен для бакалавриата в 306 вузах CSC. 5 предметов…» над текстом больше нет", async () => {
    await open();
    await screen.findByTestId("csca-overview");
    expect(screen.queryByText(/Нужен для бакалавриата в 306 вузах CSC\. 5 предметов/)).toBeNull();
    expect(screen.getByText("Новый единый стандартизированный тест для иностранных абитуриентов бакалавриата.")).toBeTruthy();
  });

  it("фото обзора на месте, а подписи нет: ни «©», ни автора и лицензии кадра (в данных обзора они есть)", async () => {
    await open();
    await screen.findByTestId("csca-overview");
    expect(screen.getByTestId("overview-photo-hero")).toBeTruthy();
    expect(screen.queryByTestId("photo-credit-toggle")).toBeNull();
    expect(screen.queryByTestId("photo-credit")).toBeNull();
    expect(screen.queryByText("©", { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByText(/Oli Liao|Pexels/, { includeHiddenElements: true })).toBeNull();
  });

  it("KY: названия вкладок и заголовки на кыргызском, подписи фото нет и там", async () => {
    await open(homeAfter(), {}, "ky");
    await screen.findByTestId("csca-overview");
    expect(screen.getByTestId("csca-tab-about")).toHaveTextContent("Экзамен жөнүндө");
    expect(screen.getByTestId("csca-tab-lessons")).toHaveTextContent("Сабактар");
    expect(screen.getByTestId("overview-photo-hero")).toBeTruthy();
    expect(screen.queryByTestId("photo-credit-toggle")).toBeNull();
    expect(screen.queryByText(/Oli Liao|Pexels/, { includeHiddenElements: true })).toBeNull();
  });
});

describe("предмет: только открытые, выбор запоминается", () => {
  const math = homeNext();
  const physics = homeNext((raw) => {
    raw.track = "csca-physics";
  });
  const byTrack = (args?: Record<string, unknown>) => (args?.p_track === "csca-physics" ? physics : math);
  const tracks = (...list: string[]) => ({ learning_csca_tracks_v1: { tracks: list } });
  const readTracks = (calls: { name: string; args?: Record<string, unknown> }[]) =>
    calls.filter((call) => call.name === "learning_track_home_v1").map((call) => call.args?.p_track);

  it("открыта одна математика: выбора нет", async () => {
    await open(byTrack, tracks("csca-math"));
    await screen.findByTestId("csca-lessons");
    expect(screen.queryByTestId("csca-subject-group")).toBeNull();
  });

  it("выбор физики читает её путь, запоминается на телефоне и ведёт в уроки физики", async () => {
    const { calls } = await open(byTrack, tracks("csca-math", "csca-physics"));
    expect(await screen.findByTestId("csca-subject-math")).toHaveProp("accessibilityState", expect.objectContaining({ checked: true }));
    await fireEvent.press(screen.getByTestId("csca-subject-physics"));
    await waitFor(() => expect(readTracks(calls)).toContain("csca-physics"));
    expect(router.setParams).toHaveBeenLastCalledWith({ subject: "physics" });
    await waitFor(async () => expect(await AsyncStorage.getItem(CSCA_SUBJECT_STORAGE_KEY)).toBe("physics"));
    await fireEvent.press(await screen.findByTestId("path-map"));
    expect(router.navigate).toHaveBeenLastCalledWith({ pathname: "/csca/progress", params: { subject: "physics" } });
    await fireEvent.press(screen.getByTestId("next-step-action"));
    expect(router.navigate).toHaveBeenLastCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ subject: "physics" }) }),
      { withAnchor: true },
    );
  });

  it("запомненная физика открывается сама", async () => {
    await AsyncStorage.setItem(CSCA_SUBJECT_STORAGE_KEY, "physics");
    const { calls } = await open(byTrack, tracks("csca-math", "csca-physics"));
    await waitFor(() => expect(screen.getByTestId("csca-subject-physics")).toHaveProp("accessibilityState", expect.objectContaining({ checked: true })));
    expect(readTracks(calls)).toContain("csca-physics");
  });

  it("путь предмета не загрузился: выбор остаётся на виду, можно вернуться к математике", async () => {
    await AsyncStorage.setItem(CSCA_SUBJECT_STORAGE_KEY, "physics");
    const answer = (args?: Record<string, unknown>) => (args?.p_track === "csca-physics" ? failure("XX000", 500) : math);
    await open(answer, tracks("csca-math", "csca-physics"));
    await screen.findByTestId("csca-error");
    await fireEvent.press(screen.getByTestId("csca-subject-math"));
    expect(await screen.findByTestId("csca-lessons")).toBeTruthy();
    expect(screen.queryByTestId("csca-error")).toBeNull();
  });

  it("запомненный, но закрытый предмет: открывается математика, чужой путь не читается", async () => {
    await AsyncStorage.setItem(CSCA_SUBJECT_STORAGE_KEY, "physics");
    const { calls } = await open(byTrack, tracks("csca-math"));
    await screen.findByTestId("csca-lessons");
    expect(screen.queryByTestId("csca-subject-group")).toBeNull();
    expect(readTracks(calls)).not.toContain("csca-physics");
  });
});
