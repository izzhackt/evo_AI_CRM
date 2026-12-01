// Экран теста как на сайте (G57-G59, G62): страницы по четыре утверждения и цельная полоса, уход только после подтверждённого
// сохранения, конфликт с кнопкой «Показать сохранённые ответы», начатый тест открывается без «Перед началом». Чтения и записи
// идут по настоящему пути приложения (слой RPC, разборщики) на поддельном транспорте; данные синтетические.
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { router } from "expo-router";
import { AccessibilityInfo, Alert, Platform, ScrollView, StyleSheet } from "react-native";

import { ASSESSMENT_RETRY_MS, ASSESSMENT_SAVE_MS } from "@/features/learning/tests/assessment-session";
import { AssessmentScreen } from "@/features/learning/tests/AssessmentScreen";
import { answersFor, attemptFixture, ATTEMPT_ID, catalogFixture, completedFixture, type FixtureKey } from "@/test-fixtures/assessment";
import type { RpcTransport, RpcTransportResult } from "@/lib/rpc";
import { announceSignOut, flushBeforeSignOut, SIGN_OUT_FLUSH_MS } from "@/session/sign-out-signal";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { failure, fakeTransport } from "@/test-fixtures/universities";
import { lightTokens } from "@/theme/tokens.generated";

const mockDisable = jest.fn();
const mockNav = { setOptions: jest.fn(), dispatch: jest.fn() };
const mockPrevent = jest.fn((..._args: unknown[]) => mockDisable);
jest.mock("expo-router", () => ({
  router: { navigate: jest.fn(), back: jest.fn(), dismissTo: jest.fn() },
  useRouter: () => ({ back: jest.fn(), canGoBack: () => true, navigate: jest.fn() }),
  useNavigation: () => mockNav,
  usePreventRemove: (...args: unknown[]) => mockPrevent(...args),
}));

const SAVE = "save_student_assessment_answers_v1";
const scrollTo = ScrollView.prototype.scrollTo as unknown as jest.Mock;

beforeEach(() => {
  jest.mocked(router.dismissTo).mockClear();
  jest.mocked(router.navigate).mockClear();
  mockDisable.mockClear();
  mockNav.setOptions.mockClear();
  mockNav.dispatch.mockClear();
  mockPrevent.mockClear();
  scrollTo.mockClear();
});

type Handlers = Record<string, unknown>;
async function open(key: FixtureKey, handlers: Handlers, props: { attemptId?: string | null } = {}) {
  const fake = fakeTransport({ student_assessments_v1: catalogFixture(key), ...handlers });
  const view = await renderPortal(<AssessmentScreen instrumentKey={key} attemptId={props.attemptId ?? null} />, testApi(fake.transport));
  return { ...fake, ...view };
}
async function begin() {
  await fireEvent.press(await screen.findByTestId("assessment-begin"));
  await screen.findByTestId("assessment-heading");
}
const guard = () => mockPrevent.mock.calls[mockPrevent.mock.calls.length - 1] as [boolean, (event: { data: { action: unknown }; repeat: () => void }) => void];

describe("прохождение: страницы и полоса прогресса (G57)", () => {
  it("orvis92: четыре утверждения на странице с номерами, «Часть 1 из 23», одна цельная полоса вместо 92 остановок", async () => {
    await open("orvis92", { start_student_assessment_v1: attemptFixture("orvis92") });
    await begin();
    expect(screen.getByTestId("assessment-heading")).toHaveTextContent("Часть 1 из 23");
    for (const n of [1, 2, 3, 4]) expect(screen.getByTestId(`assessment-prompt-o${n}`)).toHaveTextContent(`${n}. Утверждение ${n}`);
    expect(screen.queryByTestId("assessment-prompt-o5")).toBeNull();
    // По пять вариантов на утверждение, у каждого свой уникальный testID.
    expect(screen.getAllByRole("radio")).toHaveLength(20);
    const bar = screen.getByTestId("assessment-progress");
    expect(bar.props.accessibilityRole).toBe("progressbar");
    expect(bar.props.accessibilityLabel).toBe("Прогресс: 0 из 92");
    expect(bar.props.accessibilityValue).toEqual({ min: 0, max: 92, now: 0 });
    // Нет 92 нажимаемых сегментов «Задание N из 92»: полоса одна.
    expect(screen.queryAllByLabelText(/Задание \d+ из 92/)).toHaveLength(0);
    expect(screen.getByText("Ответили на 0 из 92")).toBeTruthy();
  });

  it("новый вид: полоса прогресса цветом текста, а не красным; заполняется по ответам; красная только «Далее»", async () => {
    await open("orvis92", { start_student_assessment_v1: attemptFixture("orvis92"), [SAVE]: attemptFixture("orvis92", { revision: 2 }) });
    await begin();
    const fill = () => StyleSheet.flatten(screen.getByTestId("assessment-progress-fill", { includeHiddenElements: true }).props.style);
    expect(fill()).toMatchObject({ width: "0%", backgroundColor: lightTokens.text });
    await fireEvent.press(screen.getByTestId("assessment-option-o1-4"));
    await fireEvent.press(screen.getByTestId("assessment-option-o2-2"));
    expect(fill().width).toBe(`${(2 / 92) * 100}%`);
    const background = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID).props.style).backgroundColor;
    expect(background("assessment-next")).toBe(lightTokens.accent);
    for (const id of ["assessment-prev", "assessment-exit"]) expect(background(id)).not.toBe(lightTokens.accent);
  });

  it("выбор считается в полосе и в подписи; «Далее» идёт на следующие четыре, в начало прокрутки, и называет страницу читалке", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    await open("orvis92", { start_student_assessment_v1: attemptFixture("orvis92"), [SAVE]: attemptFixture("orvis92", { revision: 2 }) });
    await begin();
    await fireEvent.press(screen.getByTestId("assessment-option-o1-4"));
    await fireEvent.press(screen.getByTestId("assessment-option-o2-2"));
    expect(screen.getByText("Ответили на 2 из 92")).toBeTruthy();
    expect(screen.getByTestId("assessment-progress").props.accessibilityValue).toEqual({ min: 0, max: 92, now: 2 });
    expect(screen.getByTestId("assessment-option-o1-4").props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByTestId("assessment-prev").props.accessibilityState).toMatchObject({ disabled: true });
    scrollTo.mockClear();
    await fireEvent.press(screen.getByTestId("assessment-next"));
    expect(screen.getByTestId("assessment-heading")).toHaveTextContent("Часть 2 из 23");
    expect(screen.getByTestId("assessment-prompt-o5")).toHaveTextContent("5. Утверждение 5");
    expect(screen.queryByTestId("assessment-prompt-o1")).toBeNull();
    expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: false });
    expect(announce).toHaveBeenCalledWith("Часть 2 из 23");
    scrollTo.mockClear();
    await fireEvent.press(screen.getByTestId("assessment-prev"));
    expect(screen.getByTestId("assessment-heading")).toHaveTextContent("Часть 1 из 23");
    expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: false }); // «Назад» тоже открывает страницу сверху
    expect(screen.getByTestId("assessment-option-o1-4").props.accessibilityState).toMatchObject({ checked: true });
    announce.mockRestore();
  });

  it("после последней (23-й) страницы идёт шаг «Готовы завершить?», на последней кнопка «Проверить и завершить»", async () => {
    await open("orvis92", { start_student_assessment_v1: attemptFixture("orvis92", { answers: answersFor("orvis92", 88) }) });
    await begin();
    // Открылось на странице первого пропущенного вопроса (89-й): страница 23.
    expect(screen.getByTestId("assessment-heading")).toHaveTextContent("Часть 23 из 23");
    expect(screen.getByTestId("assessment-prompt-o92")).toHaveTextContent("92. Утверждение 92");
    expect(screen.queryByTestId("assessment-prompt-o93")).toBeNull();
    expect(screen.getByText("Проверить и завершить")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("assessment-next"));
    expect(screen.getByTestId("assessment-heading")).toHaveTextContent("Готовы завершить?");
    expect(screen.getByText(/Осталось ответить: 4/)).toBeTruthy();
    expect(screen.getByTestId("assessment-complete").props.accessibilityState).toMatchObject({ disabled: true });
    // «К первому пропущенному вопросу» ведёт на страницу этого вопроса.
    await fireEvent.press(screen.getByTestId("assessment-first-open"));
    expect(screen.getByTestId("assessment-heading")).toHaveTextContent("Часть 23 из 23");
  });

  it("english36: по одному заданию, «Задание 1 из 36», без нумерации перед формулировкой, текст для чтения виден; полоса цельная", async () => {
    await open("english36", { start_student_assessment_v1: attemptFixture("english36") });
    await begin();
    expect(screen.getByTestId("assessment-heading")).toHaveTextContent("Задание 1 из 36");
    expect(screen.getByTestId("assessment-prompt-e1")).toHaveTextContent(/^Choose the word 1$/);
    expect(screen.getByText("Passage 1")).toBeTruthy();
    expect(screen.queryByTestId("assessment-prompt-e2")).toBeNull();
    expect(screen.getByTestId("assessment-progress").props.accessibilityLabel).toBe("Прогресс: 0 из 36");
    await fireEvent.press(screen.getByTestId("assessment-next"));
    expect(screen.getByTestId("assessment-heading")).toHaveTextContent("Задание 2 из 36");
  });

  it("языки для читалки: английские задания и варианты читаются как английские, «Не знаю» и утверждения orvis92 как русские", async () => {
    await open("english36", { start_student_assessment_v1: attemptFixture("english36") });
    await begin();
    expect(screen.getByTestId("assessment-prompt-e1").props.accessibilityLanguage).toBe("en");
    expect(screen.getByTestId("assessment-option-e1-a").props.accessibilityLanguage).toBe("en");
    expect(screen.getByTestId("assessment-option-e1-unknown").props.accessibilityLanguage).toBe("ru");
  });
});

describe("начатый тест открывается сразу (G62)", () => {
  it("есть черновик: без «Перед началом», сразу страница первого пропущенного вопроса", async () => {
    const { calls } = await open("orvis92", { student_assessments_v1: catalogFixture("orvis92", { draft: ATTEMPT_ID }), student_assessment_attempt_v1: attemptFixture("orvis92", { answers: answersFor("orvis92", 6) }) });
    expect(await screen.findByTestId("assessment-heading")).toHaveTextContent("Часть 2 из 23");
    expect(screen.queryByTestId("assessment-begin")).toBeNull();
    expect(screen.getByText("Ответили на 6 из 92")).toBeTruthy();
    expect(calls.filter((c) => c.name === "student_assessment_attempt_v1")).toHaveLength(1);
    expect(calls.some((c) => c.name === "start_student_assessment_v1")).toBe(false);
  });

  it("черновик не прочитался: остаётся «Перед началом» с ошибкой и кнопкой «Продолжить», повтор открывает тест", async () => {
    let reads = 0;
    await open("orvis92", {
      student_assessments_v1: catalogFixture("orvis92", { draft: ATTEMPT_ID }),
      student_assessment_attempt_v1: () => (++reads <= 1 ? failure(null, 0) : attemptFixture("orvis92", { answers: answersFor("orvis92", 2) })),
    });
    expect(await screen.findByTestId("assessment-start-error")).toBeTruthy();
    expect(screen.getByText("Продолжить")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("assessment-begin"));
    expect(await screen.findByTestId("assessment-heading")).toHaveTextContent("Часть 1 из 23");
  });

  it("нет начатого: сначала «Перед началом», тест открывается нажатием", async () => {
    await open("english36", { start_student_assessment_v1: attemptFixture("english36") });
    expect(await screen.findByText("Перед началом")).toBeTruthy();
    expect(screen.queryByTestId("assessment-heading")).toBeNull();
  });

  it("теста нет в каталоге: заголовок, пояснение и «вернитесь позже», как на сайте", async () => {
    await open("english36", { student_assessments_v1: { instruments: [], attempts: [] } });
    expect(await screen.findByTestId("assessment-unavailable")).toHaveTextContent("Тест пока недоступен");
    expect(screen.getByText("Мы готовим задания. Ваши предыдущие результаты сохранены.")).toBeTruthy();
    expect(screen.getByText("Вернитесь к разделу «Тесты» позже.")).toBeTruthy();
  });
});

/**
 * Вход в тест без «простыни» (дизайн-проверка #1634, замечание владельца 01.12.2026 о вводных абзацах): «Начать» на первом экране, на нём
 * только первое правило и ОДНА оговорка, остальное под «?». Содержимое синтетическое: четыре правила и пять пунктов о результате, как у
 * английского теста.
 */
const INTRO_META = {
  description: "Лид теста: он дублирует карточку каталога",
  instructions: ["Правило 1: один ответ в каждом задании", "Правило 2: без переводчика и словаря", "Правило 3: таймера нет, можно сделать паузу", "Правило 4: проверьте ответы перед завершением"],
  limitations: ["Оговорка 1: предварительный скрининг EVO, а не сертификат", "Оговорка 2: оцениваются только эти задания", "Оговорка 3: пороги не калибровались", "Оговорка 4: повтор отражает запоминание", "Оговорка 5: ответы не видят кураторы"],
};
function introCatalog(key: FixtureKey, meta: { description: string; instructions: string[]; limitations: string[] } = INTRO_META) {
  const catalog = catalogFixture(key);
  return { ...catalog, instruments: catalog.instruments.map((instrument) => ({ ...instrument, metadata: { ...instrument.metadata, ...meta } })) };
}

describe("вход в тест: без «простыни», правила и пункты о результате под «?» (дизайн-проверка #1634)", () => {
  it("свёрнуто: «Перед началом», первое правило, одна оговорка и «Начать»; лида, «Заданий: N. Можно сделать паузу…», остальных правил и пунктов нет", async () => {
    await open("english36", { student_assessments_v1: introCatalog("english36") });
    expect(await screen.findByText("Перед началом")).toBeTruthy();
    // видно сразу: первое правило и оговорка (первый пункт о результате), каждая один раз
    expect(screen.getByText(INTRO_META.instructions[0]!)).toBeTruthy();
    expect(screen.getByText(INTRO_META.limitations[0]!)).toBeTruthy();
    // лид (дубль карточки каталога) и строка словаря `introMeta` на экране не рисуются
    expect(screen.queryByText(INTRO_META.description)).toBeNull();
    expect(screen.queryByText(/Заданий:/)).toBeNull();
    expect(screen.queryByText(/Можно сделать паузу и продолжить позже/)).toBeNull();
    // остальное свёрнуто: правила 2-4, пункты 2-5 и заголовок «Что важно знать о результате»
    for (const line of [...INTRO_META.instructions.slice(1), ...INTRO_META.limitations.slice(1)]) expect(screen.queryByText(new RegExp(line))).toBeNull();
    expect(screen.queryByText("Что важно знать о результате")).toBeNull();
    // кнопка «Начать» на месте и не спрятана за раскрытием
    expect(screen.getByTestId("assessment-begin")).toHaveTextContent("Начать тест");
  });

  it("«?» у заголовка: кнопка с состоянием «свёрнуто», цель не меньше 44 pt, подпись называет, что раскрывается", async () => {
    await open("english36", { student_assessments_v1: introCatalog("english36") });
    const help = await screen.findByTestId("assessment-intro-help");
    expect(help.props.accessibilityRole).toBe("button");
    expect(help.props.accessibilityState).toEqual({ expanded: false });
    expect(help.props.accessibilityLabel).toBe("Перед началом. Что важно знать о результате");
    expect(StyleSheet.flatten(help.props.style)).toMatchObject({ width: 44, height: 44 });
  });

  it("раскрыто: все четыре правила и все пять пунктов о результате, ничего не потеряно и не повторено; повторное нажатие сворачивает", async () => {
    await open("english36", { student_assessments_v1: introCatalog("english36") });
    await fireEvent.press(await screen.findByTestId("assessment-intro-help"));
    expect(screen.getByTestId("assessment-intro-help").props.accessibilityState).toEqual({ expanded: true });
    for (const line of INTRO_META.instructions) expect(screen.getByText(`• ${line}`)).toBeTruthy();
    expect(screen.getByRole("header", { name: "Что важно знать о результате" })).toBeTruthy();
    for (const line of INTRO_META.limitations) expect(screen.getByText(`• ${line}`)).toBeTruthy();
    // оговорка из первого пункта не стоит дважды (отдельной строкой и в списке): девять пунктов, девять строк
    expect(screen.getAllByText(/^• /)).toHaveLength(INTRO_META.instructions.length + INTRO_META.limitations.length);
    expect(screen.getAllByText(new RegExp(INTRO_META.limitations[0]!))).toHaveLength(1);
    expect(screen.getByTestId("assessment-begin")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("assessment-intro-help"));
    expect(screen.queryByText(`• ${INTRO_META.instructions[1]}`)).toBeNull();
    expect(screen.getByText(INTRO_META.limitations[0]!)).toBeTruthy();
  });

  it("одно правило и один пункт: раскрывать нечего, «?» не рисуется, но оговорка и правило видны", async () => {
    await open("orvis92", { student_assessments_v1: introCatalog("orvis92", { description: "Описание", instructions: ["Единственное правило"], limitations: ["Единственная оговорка"] }) });
    expect(await screen.findByText("Единственное правило")).toBeTruthy();
    expect(screen.getByText("Единственная оговорка")).toBeTruthy();
    expect(screen.queryByTestId("assessment-intro-help")).toBeNull();
  });

  it("«Начать» работает и после раскрытия «?»: тест открывается (из свёрнутого вида его открывают все остальные тесты файла)", async () => {
    await open("english36", { student_assessments_v1: introCatalog("english36"), start_student_assessment_v1: attemptFixture("english36") });
    await fireEvent.press(await screen.findByTestId("assessment-intro-help"));
    await fireEvent.press(screen.getByTestId("assessment-begin"));
    expect(await screen.findByTestId("assessment-heading")).toHaveTextContent("Задание 1 из 36");
  });
});

describe("уход с теста (G58)", () => {
  it("защита включается, пока есть несохранённое, и снимается, когда сервер подтвердил; в обычную отправку жест назад не трогается", async () => {
    await open("orvis92", { start_student_assessment_v1: attemptFixture("orvis92"), [SAVE]: attemptFixture("orvis92", { revision: 2 }) });
    await begin();
    expect(guard()[0]).toBe(false);
    await fireEvent.press(screen.getByTestId("assessment-option-o1-3"));
    expect(guard()[0]).toBe(true);
    await waitFor(() => expect(guard()[0]).toBe(false), { timeout: 3000 });
    // Жест идёт через защиту (как «назад»): сохраняет и уходит. Выключать и включать его на каждое сохранение незачем.
    expect(mockNav.setOptions).not.toHaveBeenCalled();
  });

  it("жест назад выключается один раз, когда защита держит экран из-за сбоя, и включается, когда сбой прошёл", async () => {
    let saves = 0;
    await open("orvis92", {
      start_student_assessment_v1: attemptFixture("orvis92"),
      [SAVE]: () => (++saves <= 3 ? failure(null, 0) : attemptFixture("orvis92", { revision: 2 })),
    });
    await begin();
    await fireEvent.press(screen.getByTestId("assessment-option-o1-3"));
    await screen.findByTestId("assessment-retry-save", undefined, { timeout: 3000 });
    expect(mockNav.setOptions.mock.calls).toEqual([[{ gestureEnabled: false }]]);
    // Плашка говорит, почему жест молчит и что будет, если выйти другим путём.
    expect(screen.getByTestId("assessment-error")).toHaveTextContent(/Ответы ещё не сохранены\./);
    expect(screen.getByTestId("assessment-error")).toHaveTextContent(/через вкладки/);
    expect(screen.getByTestId("assessment-error")).toHaveTextContent(/Свайп назад выключен, пока ответы не сохранены/);
    await fireEvent.press(screen.getByTestId("assessment-retry-save"));
    await waitFor(() => expect(screen.queryByTestId("assessment-error")).toBeNull());
    expect(mockNav.setOptions.mock.calls).toEqual([[{ gestureEnabled: false }], [{ gestureEnabled: true }]]);
  });

  it("«назад» раньше таймера 0,9 с: ответ уходит сразу, после подтверждения экран закрывается сам и ничего не спрашивает", async () => {
    const { calls } = await open("orvis92", { start_student_assessment_v1: attemptFixture("orvis92"), [SAVE]: attemptFixture("orvis92", { revision: 2 }) });
    await begin();
    await fireEvent.press(screen.getByTestId("assessment-option-o1-3"));
    const repeat = jest.fn();
    await act(async () => guard()[1]({ data: { action: { type: "GO_BACK" } }, repeat }));
    expect(repeat).toHaveBeenCalledTimes(1);
    const saves = calls.filter((c) => c.name === SAVE);
    expect(saves).toHaveLength(1);
    expect(saves[0].args?.p_answers).toEqual({ o1: "3" });
    expect(screen.queryByTestId("assessment-error")).toBeNull();
  });

  it("нет связи: экран не закрывается, ответ на экране, внизу строка «Сначала сохраним ответы…» и кнопка «Повторить сохранение»", async () => {
    await open("orvis92", { start_student_assessment_v1: attemptFixture("orvis92"), [SAVE]: failure(null, 0) });
    await begin();
    await fireEvent.press(screen.getByTestId("assessment-option-o1-3"));
    const repeat = jest.fn();
    await act(async () => guard()[1]({ data: { action: { type: "GO_BACK" } }, repeat }));
    expect(repeat).not.toHaveBeenCalled();
    const notice = await screen.findByTestId("assessment-error");
    expect(notice).toHaveTextContent(/Не удалось подтвердить сохранение/);
    expect(notice).toHaveTextContent(/Сначала сохраним ответы/);
    expect(screen.getByTestId("assessment-retry-save")).toBeTruthy();
    expect(screen.getByTestId("assessment-option-o1-3").props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByTestId("assessment-save-status")).toHaveTextContent("Сохранение не подтверждено");
    expect(guard()[0]).toBe(true);
  });

  it("«Сохранить и выйти»: уходит только после подтверждённого сохранения; без связи остаётся на экране", async () => {
    let saves = 0;
    const { calls } = await open("orvis92", {
      start_student_assessment_v1: attemptFixture("orvis92"),
      // Первая запись (с её повторами слоя RPC) обрывается, следующая проходит.
      [SAVE]: () => (++saves <= 3 ? failure(null, 0) : attemptFixture("orvis92", { revision: 2 })),
    });
    await begin();
    await fireEvent.press(screen.getByTestId("assessment-option-o2-5"));
    await fireEvent.press(screen.getByTestId("assessment-exit"));
    expect(router.dismissTo).not.toHaveBeenCalled();
    expect(await screen.findByTestId("assessment-retry-save")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("assessment-retry-save"));
    await waitFor(() => expect(screen.queryByTestId("assessment-error")).toBeNull());
    await fireEvent.press(screen.getByTestId("assessment-exit"));
    await waitFor(() => expect(router.dismissTo).toHaveBeenCalledTimes(1));
    expect(router.dismissTo).toHaveBeenCalledWith("/tests"); // к «Всем тестам», а не `router.back()` во вкладку «Главная»
    expect(mockDisable).toHaveBeenCalled();
    // Один и тот же замороженный запрос на все попытки сохранить этот ответ.
    expect(new Set(calls.filter((c) => c.name === SAVE).map((c) => c.args?.p_request_id)).size).toBe(1);
  });

  it("всё сохранено: «Сохранить и выйти» уходит сразу, без обращений к серверу", async () => {
    const { calls } = await open("orvis92", { start_student_assessment_v1: attemptFixture("orvis92", { answers: answersFor("orvis92", 3) }) });
    await begin();
    await fireEvent.press(screen.getByTestId("assessment-exit"));
    await waitFor(() => expect(router.dismissTo).toHaveBeenCalledTimes(1));
    expect(calls.some((c) => c.name === SAVE)).toBe(false);
    // Поясняющей строки сайта под «Сохранить и выйти» нет (замечание владельца 01.12.2026: заголовки, данные и кнопки).
    expect(screen.queryByText("Можно вернуться к любому ответу до завершения.")).toBeNull();
  });

  it("два нажатия «назад» подряд закрывают один экран", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await open("orvis92", {
      start_student_assessment_v1: attemptFixture("orvis92"),
      [SAVE]: async () => {
        await gate;
        return attemptFixture("orvis92", { revision: 2 });
      },
    });
    await begin();
    await fireEvent.press(screen.getByTestId("assessment-option-o1-3"));
    const repeat = jest.fn();
    await act(async () => {
      guard()[1]({ data: { action: { type: "GO_BACK" } }, repeat });
      guard()[1]({ data: { action: { type: "GO_BACK" } }, repeat });
      release();
    });
    await waitFor(() => expect(repeat).toHaveBeenCalledTimes(1));
  });
});

describe("конфликт: кнопка есть, ответы на экране не пропадают (G59)", () => {
  const conflicted = () =>
    open("orvis92", {
      start_student_assessment_v1: attemptFixture("orvis92", { answers: { o1: "2" } }),
      [SAVE]: failure("40001", 409),
      student_assessment_attempt_v1: attemptFixture("orvis92", { revision: 7, answers: { o1: "5", o2: "4" } }),
    });

  it("текст обещает «Показать сохранённые ответы» - и кнопка рядом; ответы студента остаются, выбор закрыт, «Сохранить и выйти» закрыта", async () => {
    await conflicted();
    await begin();
    await fireEvent.press(screen.getByTestId("assessment-option-o3-1"));
    const notice = await screen.findByTestId("assessment-error", undefined, { timeout: 3000 });
    expect(notice).toHaveTextContent(/Тест открыт в другой вкладке/);
    expect(notice).toHaveTextContent(/Нажмите «Показать сохранённые ответы»/);
    expect(screen.getByTestId("assessment-load-saved")).toBeTruthy();
    expect(screen.getByTestId("assessment-option-o3-1").props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByTestId("assessment-option-o4-1").props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByTestId("assessment-exit").props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByTestId("assessment-save-status")).toHaveTextContent("Сохранение не подтверждено");
    // Уйти нельзя, пока не сверили: строка называет, что нажать.
    const repeat = jest.fn();
    await act(async () => guard()[1]({ data: { action: { type: "GO_BACK" } }, repeat }));
    expect(repeat).not.toHaveBeenCalled();
    expect(screen.getByTestId("assessment-error")).toHaveTextContent(/Сначала нажмите «Показать сохранённые ответы»/);
  });

  it("кнопка спрашивает подтверждение; отмена ничего не меняет, «Заменить» показывает ответы сервера, плашка исчезает", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    const { calls } = await conflicted();
    await begin();
    await fireEvent.press(screen.getByTestId("assessment-option-o3-1"));
    await fireEvent.press(await screen.findByTestId("assessment-load-saved", undefined, { timeout: 3000 }));
    expect(alert).toHaveBeenCalledTimes(1);
    const [title, message, buttons] = alert.mock.calls[0] as [string, string, { text: string; style?: string; onPress?: () => void }[]];
    expect(title).toBe("Показать сохранённые ответы");
    expect(message).toContain("Заменить ответы на экране сохранёнными?");
    expect(buttons.map((b) => b.text)).toEqual(["Отмена", "Заменить"]);
    expect(calls.some((c) => c.name === "student_assessment_attempt_v1")).toBe(false);
    await act(async () => buttons[1].onPress?.());
    await waitFor(() => expect(screen.queryByTestId("assessment-error")).toBeNull());
    expect(screen.getByText("Ответили на 2 из 92")).toBeTruthy();
    expect(screen.getByTestId("assessment-option-o1-5").props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByTestId("assessment-option-o3-1").props.accessibilityState).toMatchObject({ checked: false });
    expect(screen.getByTestId("assessment-save-status")).toHaveTextContent("Все ответы сохранены");
    alert.mockRestore();
  });

  it("чтение сохранённого не удалось: текст «Ответы на экране не изменились», кнопка остаётся", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    await open("orvis92", {
      start_student_assessment_v1: attemptFixture("orvis92"),
      [SAVE]: failure("40001", 409),
      student_assessment_attempt_v1: failure(null, 0),
    });
    await begin();
    await fireEvent.press(screen.getByTestId("assessment-option-o1-3"));
    await fireEvent.press(await screen.findByTestId("assessment-load-saved", undefined, { timeout: 3000 }));
    const buttons = (alert.mock.calls[0] as [string, string, { onPress?: () => void }[]])[2];
    await act(async () => buttons[1].onPress?.());
    expect(await screen.findByText(/Не получилось показать сохранённые ответы/)).toBeTruthy();
    expect(screen.getByTestId("assessment-load-saved")).toBeTruthy();
    expect(screen.getByTestId("assessment-option-o1-3").props.accessibilityState).toMatchObject({ checked: true });
    alert.mockRestore();
  });
});

describe("сбой сохранения без ухода", () => {
  it("«Повторить сохранение» сразу шлёт тот же запрос и убирает плашку", async () => {
    let saves = 0;
    const { calls } = await open("english36", {
      start_student_assessment_v1: attemptFixture("english36"),
      [SAVE]: () => (++saves <= 3 ? failure(null, 0) : attemptFixture("english36", { revision: 2 })),
    });
    await begin();
    await fireEvent.press(screen.getByTestId("assessment-option-e1-a"));
    expect(await screen.findByTestId("assessment-retry-save", undefined, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByTestId("assessment-error")).toHaveTextContent(/Повторите запрос перед выходом/);
    await fireEvent.press(screen.getByTestId("assessment-retry-save"));
    await waitFor(() => expect(screen.queryByTestId("assessment-error")).toBeNull());
    expect(screen.getByTestId("assessment-save-status")).toHaveTextContent("Все ответы сохранены");
    expect(new Set(calls.filter((c) => c.name === SAVE).map((c) => c.args?.p_request_id)).size).toBe(1);
  });
});

describe("упорный сбой: «Выйти без сохранения» (ревью #1559)", () => {
  /** Три неудачные отправки подряд: первая сама, две нажатием «Повторить сохранение». */
  async function offlineThreeTimes() {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    const view = await open("orvis92", { start_student_assessment_v1: attemptFixture("orvis92"), [SAVE]: failure(null, 0) });
    await begin();
    await fireEvent.press(screen.getByTestId("assessment-option-o1-3"));
    await screen.findByTestId("assessment-retry-save", undefined, { timeout: 3000 });
    return { ...view, alert };
  }
  const retry = async () => {
    await fireEvent.press(screen.getByTestId("assessment-retry-save"));
    await act(async () => undefined);
  };

  it("до трёх неудач подряд кнопки нет; на третьей рядом с повтором появляется «Выйти без сохранения»", async () => {
    const { alert } = await offlineThreeTimes();
    expect(screen.queryByTestId("assessment-leave-anyway")).toBeNull();
    await retry();
    expect(screen.queryByTestId("assessment-leave-anyway")).toBeNull();
    await retry();
    expect(await screen.findByTestId("assessment-leave-anyway")).toHaveTextContent("Выйти без сохранения");
    expect(screen.getByTestId("assessment-retry-save")).toBeTruthy();
    alert.mockRestore();
  });

  it("окно спрашивает подтверждение: «Остаться» ничего не меняет, «Выйти» снимает защиту и уходит в «Все тесты»", async () => {
    const { alert, calls, unmount } = await offlineThreeTimes();
    await retry();
    await retry();
    await fireEvent.press(await screen.findByTestId("assessment-leave-anyway"));
    expect(alert).toHaveBeenCalledTimes(1);
    const [title, message, buttons] = alert.mock.calls[0] as [string, string, { text: string; style?: string; onPress?: () => void }[]];
    expect(title).toBe("Выйти без сохранения?");
    expect(message).toBe("Ответы, которые не удалось сохранить, пропадут. Те, что сохранены раньше, останутся.");
    expect(buttons.map((b) => b.text)).toEqual(["Остаться", "Выйти"]);
    expect(buttons[0].style).toBe("cancel");
    expect(buttons[1].style).toBe("destructive");
    expect(router.dismissTo).not.toHaveBeenCalled(); // ничего не меняется, пока не выбрали «Выйти»
    await act(async () => buttons[1].onPress?.());
    expect(mockDisable).toHaveBeenCalledTimes(1); // защита снята, иначе уход перехватила бы она же
    expect(router.dismissTo).toHaveBeenCalledWith("/tests");
    // Это настоящий отказ: когда экран закроется, неотправленное не уходит на сервер (раньше закрытие слало ещё один запрос).
    const sent = calls.filter((c) => c.name === SAVE).length;
    await unmount();
    expect(calls.filter((c) => c.name === SAVE)).toHaveLength(sent);
    alert.mockRestore();
  });

  it("«Выйти» не убрало экран (уход не сработал): «Повторить сохранение» - действие студента, оно снимает отказ и шлёт запрос", async () => {
    const { alert, calls } = await offlineThreeTimes();
    await retry();
    await retry();
    await fireEvent.press(await screen.findByTestId("assessment-leave-anyway"));
    const buttons = (alert.mock.calls[0] as [string, string, { onPress?: () => void }[]])[2];
    await act(async () => buttons[1].onPress?.()); // `dismissTo` здесь мок: экран остался
    const sent = calls.filter((c) => c.name === SAVE).length;
    await retry(); // студент остался и жмёт «Повторить сохранение»
    expect(calls.filter((c) => c.name === SAVE).length).toBeGreaterThan(sent);
    alert.mockRestore();
  });

  it("выход из аккаунта посреди сбоя: закрытие экрана ничего не шлёт (токен отозван, иначе запись кончилась бы 401)", async () => {
    const { alert, calls, unmount } = await offlineThreeTimes();
    const sent = calls.filter((c) => c.name === SAVE).length;
    await act(async () => announceSignOut());
    await unmount();
    expect(calls.filter((c) => c.name === SAVE)).toHaveLength(sent);
    alert.mockRestore();
  });

  it("а закрытие экрана без отказа досылает неотправленное, как и прежде (одна попытка по возможности)", async () => {
    const { alert, calls, unmount } = await offlineThreeTimes();
    const sent = calls.filter((c) => c.name === SAVE).length;
    await unmount();
    expect(calls.filter((c) => c.name === SAVE).length).toBeGreaterThan(sent);
    alert.mockRestore();
  });

  it("на плашке сказано, что ответы ещё не сохранены и что свайп назад выключен; читалка слышит плашку целиком", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    const { alert } = await offlineThreeTimes();
    const notice = screen.getByTestId("assessment-error");
    expect(notice).toHaveTextContent(/Не удалось подтвердить сохранение/);
    expect(notice).toHaveTextContent(/Ответы ещё не сохранены/);
    const spoken = announce.mock.calls.map((c) => String(c[0])).filter((text) => text.includes("Не удалось подтвердить сохранение"));
    expect(spoken[spoken.length - 1]).toContain("Свайп назад выключен");
    announce.mockRestore();
    alert.mockRestore();
  });

  it("на Android строки про выключенный свайп нет: там «назад» идёт через защиту, как кнопка, а жест не выключается", async () => {
    const platform = jest.replaceProperty(Platform, "OS", "android");
    const { alert } = await offlineThreeTimes();
    expect(screen.getByTestId("assessment-error")).toHaveTextContent(/Ответы ещё не сохранены\./);
    expect(screen.getByTestId("assessment-error")).not.toHaveTextContent(/Свайп назад выключен/);
    platform.restore();
    alert.mockRestore();
  });

  it("ответ сервера не разобрать: повтора и «Выйти без сохранения» нет, защита снята, «Сохранить и выйти» уходит сразу", async () => {
    const { calls } = await open("orvis92", { start_student_assessment_v1: attemptFixture("orvis92"), [SAVE]: { not: "an attempt" } });
    await begin();
    await fireEvent.press(screen.getByTestId("assessment-option-o1-3"));
    const notice = await screen.findByTestId("assessment-error", undefined, { timeout: 3000 });
    expect(notice).toHaveTextContent(/Не удалось прочитать ответ сервера на сохранение/);
    expect(screen.queryByTestId("assessment-retry-save")).toBeNull();
    expect(screen.queryByTestId("assessment-leave-anyway")).toBeNull();
    expect(guard()[0]).toBe(false);
    await fireEvent.press(screen.getByTestId("assessment-exit"));
    await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/tests"));
    expect(calls.filter((c) => c.name === SAVE)).toHaveLength(1);
  });

  it("стрелка в шапке идёт тем же путём, что «Сохранить и выйти»: без связи остаётся на экране, со связью сохраняет и уходит", async () => {
    let saves = 0;
    const { calls } = await open("orvis92", {
      start_student_assessment_v1: attemptFixture("orvis92"),
      [SAVE]: () => (++saves <= 3 ? failure(null, 0) : attemptFixture("orvis92", { revision: 2 })),
    });
    await begin();
    await fireEvent.press(screen.getByTestId("assessment-option-o1-3"));
    await fireEvent.press(screen.getByTestId("assessment-title-back"));
    expect(router.dismissTo).not.toHaveBeenCalled();
    expect(await screen.findByTestId("assessment-retry-save")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("assessment-title-back"));
    await waitFor(() => expect(router.dismissTo).toHaveBeenCalledWith("/tests"));
    expect(new Set(calls.filter((c) => c.name === SAVE).map((c) => c.args?.p_request_id)).size).toBe(1);
  });
});

describe("карточка вариантов и «Пройти заново»", () => {
  it("группа вариантов называется формулировкой: у orvis92 с номером, у english36 как есть", async () => {
    await open("orvis92", { start_student_assessment_v1: attemptFixture("orvis92") });
    await begin();
    expect(screen.getByTestId("assessment-options-o1").props.accessibilityRole).toBe("radiogroup");
    expect(screen.getByTestId("assessment-options-o1").props.accessibilityLabel).toBe("1. Утверждение 1");
    expect(screen.getByTestId("assessment-options-o4").props.accessibilityLabel).toBe("4. Утверждение 4");
  });

  it("english36: группа называется заданием и читается как английская", async () => {
    await open("english36", { start_student_assessment_v1: attemptFixture("english36") });
    await begin();
    expect(screen.getByTestId("assessment-options-e1").props.accessibilityLabel).toBe("Choose the word 1");
    expect(screen.getByTestId("assessment-options-e1").props.accessibilityLanguage).toBe("en");
  });

  it("«К тестам» на результате ведёт `dismissTo`, а не кладёт каталог поверх теста", async () => {
    await open("english36", { student_assessment_attempt_v1: completedFixture("english36") }, { attemptId: ATTEMPT_ID });
    await fireEvent.press(await screen.findByTestId("assessment-back-to-tests"));
    expect(router.dismissTo).toHaveBeenCalledWith("/tests");
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("«Пройти заново» прокручивает наверх: «Перед началом» короче результата, без этого страница открылась бы с пустого низа", async () => {
    await open("english36", { student_assessment_attempt_v1: completedFixture("english36") }, { attemptId: ATTEMPT_ID });
    const again = await screen.findByTestId("assessment-restart");
    scrollTo.mockClear();
    await fireEvent.press(again);
    expect(await screen.findByTestId("assessment-begin")).toBeTruthy();
    expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: false });
  });
});

describe("повтор в полёте не прячет плашку и «Выйти без сохранения» (ревью #1581)", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  /**
   * Два шага, как в самой сессии: сначала срабатывает таймер (сессия ставит «сохраняем», экран отрисован), потом доходят ответы сети.
   * Один `act` склеил бы их, и состояние «сохраняем» ни разу не отрисовалось бы: тесты проходили и без исправления (ревью, мелочь 16).
   */
  const tick = async (ms: number) => {
    await act(async () => {
      jest.advanceTimersByTime(ms);
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
  };
  /**
   * Сервер, который отвечает, когда тест позволит: каждая отправка зависает, пока её не отпустили. Так состояние «сохраняем» держится
   * сколько нужно, а не исчезает в том же `act`, где пришёл ответ. Сбой - обычная ошибка без кода: слой RPC её не повторяет,
   * ровно одно обращение на отправку.
   */
  function gate() {
    const waiting: { resolve: (reply: unknown) => void; reject: (error: unknown) => void }[] = [];
    const handler = () => new Promise<unknown>((resolve, reject) => void waiting.push({ resolve, reject }));
    const settle = () =>
      act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
    return {
      handler,
      pending: () => waiting.length,
      fail: async () => {
        waiting.shift()?.reject(new Error("net"));
        await settle();
      },
      succeed: async (reply: unknown) => {
        waiting.shift()?.resolve(reply);
        await settle();
      },
    };
  }
  /** Ответ выбран, первая отправка идёт. */
  async function openOffline(save: () => unknown) {
    const view = await open("orvis92", { start_student_assessment_v1: attemptFixture("orvis92"), [SAVE]: save });
    await begin();
    await fireEvent.press(screen.getByTestId("assessment-option-o1-3"));
    return view;
  }
  const notice = "Не удалось подтвердить сохранение";
  const noticeShown = () => {
    expect(screen.getByTestId("assessment-error")).toHaveTextContent(new RegExp(notice));
    expect(screen.getByTestId("assessment-retry-save")).toBeTruthy();
  };
  /** Три неудачные отправки подряд; четвёртая (по таймеру) уже идёт и висит. */
  async function failThreeTimes(g: ReturnType<typeof gate>) {
    await tick(ASSESSMENT_SAVE_MS); // отправка 1 идёт: обычное сохранение, плашки ещё нет
    expect(g.pending()).toBe(1);
    expect(screen.queryByTestId("assessment-error")).toBeNull();
    await g.fail();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await tick(ASSESSMENT_RETRY_MS); // повтор идёт
      noticeShown(); // сбой держится, пока повтор в полёте
      await g.fail();
    }
    noticeShown();
    expect(screen.getByTestId("assessment-leave-anyway")).toBeTruthy();
  }

  it("повтор висит в полёте (на плохой связи до минуты): плашка, «Повторить» и «Выйти без сохранения» на месте всё это время", async () => {
    const g = gate();
    await openOffline(g.handler);
    await failThreeTimes(g);
    await tick(ASSESSMENT_RETRY_MS); // отправка 4 повисла
    expect(g.pending()).toBe(1);
    const present = () => {
      expect(screen.getByTestId("assessment-save-status")).toHaveTextContent(/Сохраняем/);
      noticeShown();
      expect(screen.getByTestId("assessment-leave-anyway")).toBeTruthy();
    };
    present();
    await tick(60_000); // висит целую минуту
    present();
    await g.fail(); // ... и не прошла: тот же сбой, плашка не мигала
    expect(screen.getByTestId("assessment-save-status")).toHaveTextContent("Сохранение не подтверждено");
    noticeShown();
    expect(screen.getByTestId("assessment-leave-anyway")).toBeTruthy();
  });

  it("быстрый цикл отказов: жест назад выключается один раз на весь сбой, а плашка читается читалкой один раз, не на каждом круге", async () => {
    // `announceForAccessibility` в Jest уже общий мок: вызовы прошлых тестов копятся, поэтому счёт начинается с нуля.
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    announce.mockClear();
    const g = gate();
    await openOffline(g.handler);
    await failThreeTimes(g);
    for (let cycle = 0; cycle < 4; cycle += 1) {
      await tick(ASSESSMENT_RETRY_MS);
      noticeShown(); // повтор в полёте
      await g.fail();
    }
    expect(mockNav.setOptions.mock.calls).toEqual([[{ gestureEnabled: false }]]); // раньше [false, true, false, true, ...]
    expect(announce.mock.calls.map((call) => String(call[0])).filter((text) => text.includes(notice))).toHaveLength(1); // раньше по разу на круг
    expect(screen.getByTestId("assessment-leave-anyway")).toBeTruthy();
    announce.mockRestore();
  });

  it("связь вернулась: плашка и кнопка исчезают, жест включается, на iPhone читалка говорит «Все ответы сохранены» один раз, и больше ничего", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    announce.mockClear();
    const g = gate();
    await openOffline(g.handler);
    await failThreeTimes(g);
    await tick(ASSESSMENT_RETRY_MS);
    await g.succeed(attemptFixture("orvis92", { revision: 2 }));
    expect(screen.queryByTestId("assessment-error")).toBeNull();
    expect(screen.queryByTestId("assessment-leave-anyway")).toBeNull();
    expect(screen.getByTestId("assessment-save-status")).toHaveTextContent("Все ответы сохранены");
    expect(mockNav.setOptions.mock.calls).toEqual([[{ gestureEnabled: false }], [{ gestureEnabled: true }]]);
    const spoken = announce.mock.calls.map((call) => String(call[0]));
    expect(spoken).toHaveLength(2);
    expect(spoken[0]).toContain(notice);
    expect(spoken[1]).toBe("Все ответы сохранены"); // у сайта это живая область строки статуса, на iPhone они не работают
    announce.mockRestore();
  });

  it("обычное сохранение без сбоя: отдельного «Все ответы сохранены» нет, говорит только живая область строки статуса", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    announce.mockClear();
    const g = gate();
    await openOffline(g.handler);
    await tick(ASSESSMENT_SAVE_MS); // отправка идёт
    await g.succeed(attemptFixture("orvis92", { revision: 2 }));
    expect(screen.getByTestId("assessment-save-status")).toHaveTextContent("Все ответы сохранены");
    expect(announce.mock.calls.map((call) => String(call[0]))).not.toContain("Все ответы сохранены");
    announce.mockRestore();
  });

  it("на Android о восстановлении говорит живая область строки статуса сама: отдельного объявления нет", async () => {
    const platform = jest.replaceProperty(Platform, "OS", "android");
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    announce.mockClear();
    const g = gate();
    await openOffline(g.handler);
    await failThreeTimes(g);
    await tick(ASSESSMENT_RETRY_MS);
    await g.succeed(attemptFixture("orvis92", { revision: 2 }));
    expect(screen.getByTestId("assessment-save-status")).toHaveTextContent("Все ответы сохранены");
    expect(announce.mock.calls.map((call) => String(call[0])).filter((text) => text === "Все ответы сохранены")).toHaveLength(0);
    platform.restore();
    announce.mockRestore();
  });

  it("к сказанному сбою прибавилась строка (попытка выйти): читалка говорит только её, а не плашку целиком", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    announce.mockClear();
    const g = gate();
    await openOffline(g.handler);
    await tick(ASSESSMENT_SAVE_MS);
    await g.fail();
    noticeShown();
    expect(announce).toHaveBeenCalledTimes(1);
    expect(String(announce.mock.calls[0][0])).toContain(notice); // плашка появилась: читается вся
    await fireEvent.press(screen.getByTestId("assessment-title-back")); // «назад» шлёт повтор и ждёт ответа
    expect(g.pending()).toBe(1);
    await g.fail();
    await waitFor(() => expect(announce.mock.calls.length).toBe(2));
    const added = String(announce.mock.calls[1][0]);
    expect(added).toContain("Сначала сохраним ответы");
    expect(added).not.toContain(notice);
    expect(added).not.toContain("Ответы ещё не сохранены");
    announce.mockRestore();
  });

  it("студент выбрал другой ответ посреди сбоя (статус «Есть несохранённые ответы»): плашка и кнопка не пропадают", async () => {
    const g = gate();
    await openOffline(g.handler);
    await failThreeTimes(g);
    await fireEvent.press(screen.getByTestId("assessment-option-o2-4"));
    expect(screen.getByTestId("assessment-save-status")).toHaveTextContent("Есть несохранённые ответы");
    noticeShown();
    expect(screen.getByTestId("assessment-leave-anyway")).toBeTruthy();
  });

  // Блок сбоя стоит наверху страницы, а «Сохранить и выйти» и «Завершить» внизу: блок показывается, если его верх выше видимой части
  // (QA 24, N2). Раскладки в Jest нет, телефон сообщает её событием: раннер лежит на 16 от начала содержимого, блок на 108 от раннера.
  describe("блок сбоя в видимой части (QA 24, N2)", () => {
    const BLOCK_Y = 108;
    const shown = { y: 16 + BLOCK_Y - 12, animated: false }; // верх раннера + верх блока - запас над блоком
    const scrollTo900 = () => fireEvent.scroll(screen.getByTestId("assessment-screen-scroll"), { nativeEvent: { contentOffset: { y: 900 } } });
    const layout = (id: string, y: number) => fireEvent(screen.getByTestId(id), "layout", { nativeEvent: { layout: { x: 0, y, width: 370, height: 200 } } });

    it("блок появился, пока студент внизу страницы: страница идёт к нему один раз; круги повтора её не двигают, читалка говорит один раз", async () => {
      // `announceForAccessibility` в Jest уже общий мок: вызовы прошлых тестов копятся, поэтому счёт начинается с нуля.
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
      announce.mockClear();
      const g = gate();
      await openOffline(g.handler);
      await layout("assessment-runner", 16);
      await scrollTo900();
      scrollTo.mockClear();
      await tick(ASSESSMENT_SAVE_MS); // отправка 1 идёт
      await g.fail(); // не удалась: блок появился, его раскладка ещё не пришла
      noticeShown();
      expect(scrollTo).not.toHaveBeenCalled();
      await layout("assessment-error", BLOCK_Y);
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(scrollTo).toHaveBeenLastCalledWith(shown);
      // Сбой держится, студент читает вопросы ниже: круги повтора не должны уводить его от них.
      for (let cycle = 0; cycle < 4; cycle += 1) {
        await scrollTo900();
        await tick(ASSESSMENT_RETRY_MS);
        await g.fail();
      }
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(announce.mock.calls.map((call) => String(call[0])).filter((text) => text.includes(notice))).toHaveLength(1);
      announce.mockRestore();
    });

    it("страница вверху или верх блока ниже верха окна: блок на виду, страница не двигается", async () => {
      const g = gate();
      await openOffline(g.handler);
      await layout("assessment-runner", 16);
      scrollTo.mockClear(); // возврат наверх при «Начать» (D3) здесь не предмет
      await tick(ASSESSMENT_SAVE_MS);
      await g.fail();
      await layout("assessment-error", BLOCK_Y);
      noticeShown();
      expect(scrollTo).not.toHaveBeenCalled();
      await fireEvent.scroll(screen.getByTestId("assessment-screen-scroll"), { nativeEvent: { contentOffset: { y: 100 } } });
      await tick(ASSESSMENT_RETRY_MS);
      await g.fail();
      expect(scrollTo).not.toHaveBeenCalled();
    });

    it("«Сохранить и выйти» с низа страницы: блок со строкой «Сначала сохраним ответы…» показан; нажатие снова после прокрутки вниз показывает снова, а когда блок на виду, страница стоит", async () => {
      const g = gate();
      await openOffline(g.handler);
      await layout("assessment-runner", 16);
      scrollTo.mockClear();
      await tick(ASSESSMENT_SAVE_MS);
      await g.fail(); // блок появился, страница вверху: он на виду
      await layout("assessment-error", BLOCK_Y);
      expect(scrollTo).not.toHaveBeenCalled();
      const pressExit = async () => {
        await fireEvent.press(screen.getByTestId("assessment-exit"));
        expect(g.pending()).toBe(1); // выход шлёт повтор и ждёт ответа
        await g.fail();
      };

      await scrollTo900(); // студент долистал до «Сохранить и выйти»
      await pressExit();
      expect(screen.getByTestId("assessment-error")).toHaveTextContent(/Сначала сохраним ответы/);
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(scrollTo).toHaveBeenLastCalledWith(shown);

      await scrollTo900(); // ушёл вниз и нажал ещё раз: строки те же, но нажатие ответа ждёт
      await pressExit();
      expect(scrollTo).toHaveBeenCalledTimes(2);

      await pressExit(); // блок на виду (страница там, куда её привела прокрутка): страница стоит
      expect(scrollTo).toHaveBeenCalledTimes(2);
    });

    /** Тест английского: 35 ответов есть, последний выбран, открыт шаг «Готовы завершить?». */
    async function openReview(handlers: Handlers) {
      await open("english36", { start_student_assessment_v1: attemptFixture("english36", { answers: answersFor("english36", 35) }), ...handlers });
      await begin();
      await fireEvent.press(screen.getByTestId("assessment-option-e36-a"));
      await fireEvent.press(screen.getByTestId("assessment-next"));
      expect(await screen.findByText("Готовы завершить?")).toBeTruthy();
      await layout("assessment-runner", 16);
      scrollTo.mockClear();
    }

    it("«Завершить» не удалось и блок появился, пока студент внизу страницы: страница идёт к нему (блок появляется заново, телефон снова сообщает его раскладку)", async () => {
      await openReview({
        [SAVE]: attemptFixture("english36", { revision: 2, answers: answersFor("english36", 36) }),
        complete_student_assessment_v1: () => failure(null, 0),
      });
      await scrollTo900();
      await fireEvent.press(screen.getByTestId("assessment-complete"));
      await screen.findByTestId("assessment-error");
      expect(scrollTo).not.toHaveBeenCalled(); // раскладки блока ещё нет
      await layout("assessment-error", BLOCK_Y);
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(scrollTo).toHaveBeenLastCalledWith(shown);
    });

    it("сохранение не идёт, блок держится всё время, студент нажал «Завершить» с низа страницы и снова получил отказ: блок показан снова (строки те же, нажатия ответа ждут)", async () => {
      await openReview({ [SAVE]: () => failure(null, 0) });
      await tick(ASSESSMENT_SAVE_MS);
      await screen.findByTestId("assessment-error");
      await layout("assessment-error", BLOCK_Y); // страница вверху: блок на виду
      expect(scrollTo).not.toHaveBeenCalled();
      await scrollTo900();
      await fireEvent.press(screen.getByTestId("assessment-complete"));
      await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(1));
      expect(scrollTo).toHaveBeenLastCalledWith(shown);
    });

    it("блок исчез (связь вернулась) и появился снова: показ идёт по его новому положению, а не по прежнему", async () => {
      const g = gate();
      await openOffline(g.handler);
      await layout("assessment-runner", 16);
      await tick(ASSESSMENT_SAVE_MS);
      await g.fail();
      await layout("assessment-error", BLOCK_Y);
      await tick(ASSESSMENT_RETRY_MS);
      await g.succeed(attemptFixture("orvis92", { revision: 2 })); // сохранилось: блока нет
      expect(screen.queryByTestId("assessment-error")).toBeNull();

      await fireEvent.press(screen.getByTestId("assessment-option-o2-4"));
      await tick(ASSESSMENT_SAVE_MS);
      await scrollTo900();
      scrollTo.mockClear();
      await g.fail(); // сбой снова, блок появился уже в другом месте (выше стала карточка)
      await layout("assessment-error", 130);
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(scrollTo).toHaveBeenLastCalledWith({ y: 16 + 130 - 12, animated: false });
    });

    it("строка «Сначала сохраним ответы…» ушла (студент подтвердил «Выйти без сохранения», экран остался), а блок остался: страница не двигается, потому что ничего не добавилось и отказа не было", async () => {
      const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
      const g = gate();
      await openOffline(g.handler);
      await layout("assessment-runner", 16);
      await failThreeTimes(g);
      await layout("assessment-error", BLOCK_Y);
      scrollTo.mockClear();
      await scrollTo900();
      await fireEvent.press(screen.getByTestId("assessment-exit"));
      expect(g.pending()).toBe(1);
      await g.fail(); // выход не удался: к блоку прибавилась строка, страница идёт к нему
      expect(screen.getByTestId("assessment-error")).toHaveTextContent(/Сначала сохраним ответы/);
      expect(scrollTo).toHaveBeenCalledTimes(1);

      await scrollTo900(); // студент ушёл вниз и выбрал «Выйти без сохранения»
      await fireEvent.press(screen.getByTestId("assessment-leave-anyway"));
      const buttons = (alert.mock.calls[0] as [string, string, { onPress?: () => void }[]])[2];
      await act(async () => buttons[1].onPress?.()); // в Jest экран остаётся (`dismissTo` - заглушка): строка уходит, блок на месте
      expect(screen.getByTestId("assessment-error")).not.toHaveTextContent(/Сначала сохраним ответы/);
      expect(screen.getByTestId("assessment-error")).toBeTruthy();
      expect(scrollTo).toHaveBeenCalledTimes(1); // строки не прибавилось, отказа не было: тот же блок, страница стоит
      alert.mockRestore();
    });

    it("«Завершить» нажато, когда блок уже на экране: пока отправка идёт, страница стоит; отказ пришёл - блок показан один раз (начало завершения не повод)", async () => {
      const g = gate();
      await openReview({ [SAVE]: g.handler });
      await tick(ASSESSMENT_SAVE_MS); // отправка 1 идёт
      await g.fail(); // не удалась: блок появился
      await layout("assessment-error", BLOCK_Y); // страница вверху: блок на виду
      expect(scrollTo).not.toHaveBeenCalled();
      await scrollTo900(); // студент ушёл вниз, блок выше видимой части и его раскладка известна
      await fireEvent.press(screen.getByTestId("assessment-complete")); // «Завершить»: сначала досылается несохранённое, отправка повисла
      expect(g.pending()).toBe(1);
      expect(scrollTo).not.toHaveBeenCalled(); // отказа ещё нет: страница стоит
      await g.fail(); // отправка не прошла: «Завершить» не удалось
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(scrollTo).toHaveBeenLastCalledWith(shown);
    });
  });
});

describe("жест назад и квитанция, которую не удалось прочитать (ревью #1581)", () => {
  it("на Android `gestureEnabled` не трогается вовсе: там он не действует, а «назад» идёт через защиту", async () => {
    const platform = jest.replaceProperty(Platform, "OS", "android");
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    await open("orvis92", { start_student_assessment_v1: attemptFixture("orvis92"), [SAVE]: failure(null, 0) });
    await begin();
    await fireEvent.press(screen.getByTestId("assessment-option-o1-3"));
    await screen.findByTestId("assessment-retry-save", undefined, { timeout: 3000 });
    expect(mockNav.setOptions).not.toHaveBeenCalled();
    platform.restore();
    alert.mockRestore();
  });

  it("квитанцию сохранения не прочитать: строка без «повторите запрос» и без кнопок, следующий ответ уходит с продвинутой ревизией", async () => {
    let saves = 0;
    const { calls } = await open("orvis92", {
      start_student_assessment_v1: attemptFixture("orvis92"),
      [SAVE]: () => (++saves === 1 ? { attemptId: ATTEMPT_ID, revision: 2 } : attemptFixture("orvis92", { revision: 3 })),
    });
    await begin();
    await fireEvent.press(screen.getByTestId("assessment-option-o1-3"));
    const notice = await screen.findByTestId("assessment-error", undefined, { timeout: 3000 });
    expect(notice).toHaveTextContent(/Не удалось прочитать ответ сервера на сохранение/);
    expect(notice).not.toHaveTextContent(/Повторите запрос/);
    expect(screen.queryByTestId("assessment-retry-save")).toBeNull();
    expect(screen.queryByTestId("assessment-leave-anyway")).toBeNull();
    expect(guard()[0]).toBe(false);
    await fireEvent.press(screen.getByTestId("assessment-option-o2-4"));
    await waitFor(() => expect(screen.queryByTestId("assessment-error")).toBeNull(), { timeout: 3000 });
    const writes = calls.filter((c) => c.name === SAVE);
    expect(writes).toHaveLength(2);
    expect(writes[1].args?.p_expected_revision).toBe(2); // без ревизии из ответа ушла бы 1 и дала бы ложный конфликт
    expect(screen.queryByTestId("assessment-load-saved")).toBeNull();
    expect(screen.getByTestId("assessment-save-status")).toHaveTextContent("Все ответы сохранены");
  });

  it("формулировка идёт отдельным элементом прямо перед вариантами своей группы: читалка называет её, не дожидаясь подписи контейнера", async () => {
    await open("orvis92", { start_student_assessment_v1: attemptFixture("orvis92") });
    await begin();
    type Json = { type: string; props?: Record<string, unknown>; children?: (Json | string)[] | null } | (Json | string)[] | null;
    const order: string[] = [];
    const walk = (node: Json) => {
      if (node === null || typeof node === "string") return;
      if (Array.isArray(node)) return node.forEach((child) => walk(child as Json));
      const id = node.props?.testID;
      if (typeof id === "string" && /^assessment-(prompt|options)-o[12]$/.test(id)) order.push(id);
      (node.children ?? []).forEach((child) => walk(child as Json));
    };
    walk(screen.toJSON() as Json);
    expect(order).toEqual(["assessment-prompt-o1", "assessment-options-o1", "assessment-prompt-o2", "assessment-options-o2"]);
    expect(screen.getByTestId("assessment-prompt-o1").props.accessible).not.toBe(false);
  });
});

describe("прокрутка страницы теста при смене стадии (QA 23, D3)", () => {
  /** Студент долистал «Перед началом» до кнопки: прокрутка страницы не нулевая. */
  const scrollIntroDown = () => fireEvent.scroll(screen.getByTestId("assessment-screen-scroll"), { nativeEvent: { contentOffset: { y: 900 } } });
  const toTop = { y: 0, animated: false };

  it("«Начать»: вопросы открываются сверху, а не с той прокрутки, на которой нажали кнопку (первое утверждение не уходит выше экрана)", async () => {
    await open("orvis92", { start_student_assessment_v1: attemptFixture("orvis92") });
    const start = await screen.findByTestId("assessment-begin");
    await scrollIntroDown();
    scrollTo.mockClear();
    await fireEvent.press(start);
    await screen.findByTestId("assessment-heading");
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(toTop));
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it("«Продолжить» (начатый тест открывается сразу): страница вопросов тоже сверху после загрузки черновика", async () => {
    await open("orvis92", { student_assessments_v1: catalogFixture("orvis92", { draft: ATTEMPT_ID }), student_assessment_attempt_v1: attemptFixture("orvis92", { answers: answersFor("orvis92", 6) }) });
    await screen.findByTestId("assessment-heading");
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(toTop));
  });

  it("итог открывается сверху, а не с низа последней страницы; сбой завершения студента наверх не бросает", async () => {
    let completes = 0;
    await open("english36", {
      start_student_assessment_v1: attemptFixture("english36", { answers: answersFor("english36", 35) }),
      [SAVE]: attemptFixture("english36", { revision: 2, answers: answersFor("english36", 36) }),
      complete_student_assessment_v1: () => (++completes <= 3 ? failure(null, 0) : completedFixture("english36")),
    });
    await begin();
    await fireEvent.press(screen.getByTestId("assessment-option-e36-a"));
    await fireEvent.press(screen.getByTestId("assessment-next"));
    expect(await screen.findByText("Готовы завершить?")).toBeTruthy();
    // Завершение не удалось (обрыв): тот же шаг «Готовы завершить?», страница остаётся где была.
    scrollTo.mockClear();
    await fireEvent.press(screen.getByTestId("assessment-complete"));
    await waitFor(() => expect(screen.getByTestId("assessment-error")).toBeTruthy());
    expect(scrollTo).not.toHaveBeenCalled();
    // Повторное нажатие дошло: итог.
    await fireEvent.press(screen.getByTestId("assessment-complete"));
    await screen.findByTestId("assessment-result");
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(toTop));
  });
});

describe("кнопка «Выйти»: неотправленные ответы уходят до отзыва токена (решение владельца 27.11)", () => {
  const saves = (calls: { name: string }[]) => calls.filter((c) => c.name === SAVE);
  // Те же три шага делает `SessionProvider.signOut` (сам провайдер, порядок и одну цепочку на два нажатия проверяет `sign-out-signal.test.tsx`).
  const signOutLikeProvider = async (logout: () => void) => {
    await flushBeforeSignOut();
    announceSignOut();
    logout();
  };
  /** Экран теста со своим ответом сервера на сохранение (запрос не отвечает, отказ связи); `sent`: сколько раз сохранение отправлено. */
  async function openWithSave(save: () => PromiseLike<RpcTransportResult>) {
    const fake = fakeTransport({ student_assessments_v1: catalogFixture("orvis92"), start_student_assessment_v1: attemptFixture("orvis92") });
    const sent: string[] = [];
    const transport: RpcTransport = (name, args, options) => {
      if (name !== SAVE) return fake.transport(name, args, options);
      sent.push(name);
      return save();
    };
    const view = await renderPortal(<AssessmentScreen instrumentKey="orvis92" attemptId={null} />, testApi(transport));
    await begin();
    return { sent, ...view };
  }
  const offline = async (): Promise<RpcTransportResult> => ({ data: null, error: { code: null }, status: 0 });
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("ответ, не успевший уйти по таймеру, уходит ДО отзыва токена; потом ни выбор, ни таймер, ни закрытие экрана ничего не шлют", async () => {
    const { calls, unmount } = await open("orvis92", { start_student_assessment_v1: attemptFixture("orvis92"), [SAVE]: attemptFixture("orvis92", { revision: 2 }) });
    await begin();
    await fireEvent.press(screen.getByTestId("assessment-option-o1-3"));
    expect(saves(calls)).toHaveLength(0);
    const sentAtLogout: number[] = [];
    await act(async () => {
      await signOutLikeProvider(() => void sentAtLogout.push(saves(calls).length));
    });
    expect(sentAtLogout).toEqual([1]); // к отзыву токена запись уже ушла
    await fireEvent.press(screen.getByTestId("assessment-option-o2-3")); // студент ещё успел нажать: сессия брошена, запись не уйдёт
    await act(async () => {
      await jest.advanceTimersByTimeAsync(30_000);
    });
    await unmount();
    expect(saves(calls)).toHaveLength(1);
  });

  it("без связи (сервер не отвечает): выход идёт дальше ровно через 3 с, и запрос не повторяется", async () => {
    const { sent, unmount } = await openWithSave(() => new Promise(() => undefined));
    await fireEvent.press(screen.getByTestId("assessment-option-o1-3"));
    const logout = jest.fn();
    await act(async () => {
      void signOutLikeProvider(logout);
      await jest.advanceTimersByTimeAsync(SIGN_OUT_FLUSH_MS - 1);
    });
    expect(sent).toHaveLength(1); // досылка попробовала и ждёт ответа
    expect(logout).not.toHaveBeenCalled();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
    expect(logout).toHaveBeenCalledTimes(1);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(60_000);
    });
    await unmount();
    expect(sent).toHaveLength(1); // сессия брошена: ни повтора, ни досылки при закрытии экрана
  });

  it("контроль: без выхода сбой связи повторяется по таймеру", async () => {
    const { sent } = await openWithSave(offline);
    await fireEvent.press(screen.getByTestId("assessment-option-o1-3"));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10_000);
    });
    expect(sent.length).toBeGreaterThan(3); // первая отправка (до трёх попыток слоя RPC) и повторы сессии каждые 3 с
  });

  it("сбой связи (запрос отклонён сразу): выход не ждёт, и повтора по таймеру нет", async () => {
    const { sent, unmount } = await openWithSave(offline);
    await fireEvent.press(screen.getByTestId("assessment-option-o1-3"));
    const logout = jest.fn();
    await act(async () => {
      await signOutLikeProvider(logout); // часы стоят: с ожиданием в 3 с этот вызов завис бы
    });
    expect(logout).toHaveBeenCalledTimes(1);
    const atLogout = sent.length; // слой RPC сам пробует отправить обрывом поражённую запись до трёх раз подряд, без пауз
    expect(atLogout).toBeGreaterThan(0);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(60_000);
    });
    await unmount();
    expect(sent).toHaveLength(atLogout); // таймер повтора снят сигналом, закрытие экрана ничего не досылает
  });
});
