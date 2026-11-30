// Путь на «Главной» в новом виде (вариант B «Живой EVO», 30.11.2026): белая пилюля текущего шага в шапке открывает весь путь
// карточкой первой на листе, прокрутка к текущему шагу, «Свернуть» возвращает к карточке, шапка на фото под градиентом, вход
// блоков по очереди. Правила закрепления и рамок частей пути (JourneySection) проверяются здесь же: ими живёт шапка пути.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { AccessibilityInfo, Animated, ScrollView } from "react-native";
import { getPortalStrings } from "@web/lib/portal/i18n";

import { PIN_MAX_SHARE, cardEdge, journeyEdges, rowPinned } from "@/features/admission/JourneySection";
import { HomeScreen } from "@/features/home/HomeScreen";
import { SHEET_OVERLAP } from "@/features/home/sheet";
import { lightTokens } from "@/theme/tokens.generated";
import { setReducedMotionForTests } from "@/ui/motion";
import { homeHandlers, moveNow, restoreNow, saved, setNow } from "@/test-fixtures/home";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { fakeTransport } from "@/test-fixtures/universities";

jest.mock("@/config", () => ({ getConfig: () => ({ supabaseUrl: "http://localhost:46421", supabasePublishableKey: "k", portalBaseUrl: "http://localhost:46430" }) }));
jest.mock("expo-router", () => ({ router: { navigate: jest.fn() }, useLocalSearchParams: jest.fn(() => ({})) }));
jest.mock("expo-file-system", () => jest.requireActual("@/test-fixtures/memory-file-system").memoryFileSystem());
jest.mock("expo-status-bar", () => ({ setStatusBarStyle: jest.fn(), StatusBar: () => null }));

const scrollTo = ScrollView.prototype.scrollTo as unknown as jest.Mock;
const flat = (node: { props: { style?: unknown } }) => Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean)) as Record<string, unknown>;
const layout = (height: number, y = 0) => ({ nativeEvent: { layout: { x: 0, y, width: 358, height } } });

/** Блоки списка экрана сверху вниз и индексы закреплённых: то, что ScrollView получает от «Главной». */
function scrollBlocks() {
  const scroll = screen.getByTestId("screen-scroll");
  const content = (scroll.children as { children: { props: { testID?: string } }[] }[])[1];
  return { ids: content.children.map((child) => child.props.testID), sticky: scroll.props.stickyHeaderIndices as number[] | undefined };
}

beforeEach(async () => {
  jest.requireMock("expo-file-system").__files.clear();
  await AsyncStorage.clear();
  scrollTo.mockClear();
  (AccessibilityInfo.announceForAccessibility as jest.Mock).mockClear();
  setNow("2026-09-08T05:00:00Z");
});
afterEach(() => {
  restoreNow();
  jest.restoreAllMocks();
  setReducedMotionForTests(true);
});

describe("блоки экрана: шапка за полями экрана, под ней лист; путь открывает пилюля", () => {
  it("свёрнутый путь (по умолчанию у всех): шапка, затем блоки листа; строки шага и закреплённых блоков нет", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("slot-news");
    const { ids, sticky } = scrollBlocks();
    expect(ids.slice(0, 3)).toEqual(["home-screen", "slot-evo", "slot-case"]);
    expect(sticky).toBeUndefined();
    expect(screen.queryByTestId("journey-now-row")).toBeNull();
    expect(screen.queryByTestId("journey-end", { includeHiddenElements: true })).toBeNull();
  });

  it("шапка выходит за поля экрана (от верха и во всю ширину), первый блок листа - на 16 ниже его скруглённого верха", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("slot-news");
    expect(flat(screen.getByTestId("home-screen"))).toMatchObject({ marginTop: -16, marginHorizontal: -16 });
    expect(flat(screen.getByTestId("home-sheet-edge", { includeHiddenElements: true }))).toMatchObject({ height: SHEET_OVERLAP, borderTopLeftRadius: 28, borderTopRightRadius: 28, backgroundColor: lightTokens.bg, bottom: 0 });
    expect(flat(screen.getByTestId("slot-evo")).marginTop).toBe(16 - SHEET_OVERLAP);
    expect(flat(screen.getByTestId("slot-case")).marginTop).toBe(24);
  });

  it("пилюля «2 из 7» раскрывает путь карточкой первой на листе; «Свернуть» в карточке сворачивает его", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    const pill = await screen.findByTestId("journey-now");
    expect(pill.props.accessibilityState).toMatchObject({ expanded: false });
    await fireEvent.press(pill);
    await screen.findByTestId("journey-body");
    expect(scrollBlocks().ids.slice(0, 3)).toEqual(["home-screen", "journey", "slot-evo"]);
    expect(screen.getByTestId("journey-card-title")).toHaveTextContent("Путь поступления: Малайзия");
    expect(flat(screen.getByTestId("journey")).marginTop).toBe(16 - SHEET_OVERLAP);
    expect(flat(screen.getByTestId("slot-evo")).marginTop).toBe(24); // первым на листе теперь путь
    expect(screen.getByTestId("journey-now").props.accessibilityState).toMatchObject({ expanded: true });
    await fireEvent.press(screen.getByTestId("journey-fold"));
    await waitFor(() => expect(screen.queryByTestId("journey-body")).toBeNull());
    expect(scrollBlocks().ids.slice(0, 2)).toEqual(["home-screen", "slot-evo"]);
  });

  it("без прогресса (approved): на пилюле «Все шаги», она раскрывает путь", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport, { tier: "approved" }));
    const pill = await screen.findByTestId("journey-all");
    expect(pill.props.accessibilityLabel).toBe("Все шаги");
    expect(screen.queryByTestId("journey-now")).toBeNull();
    await fireEvent.press(pill);
    expect(await screen.findByTestId("journey-body")).toBeTruthy();
  });

  it("страны нет: плашка без пилюли и без фото, выбор страны первым блоком листа", async () => {
    const { transport } = fakeTransport(homeHandlers("MY", { student_country_choice_v1: { country: null, source: "none", savedAt: null } }));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByText("Выберите страну");
    const { ids, sticky } = scrollBlocks();
    expect(ids[0]).toBe("home-screen");
    expect(sticky).toBeUndefined();
    expect(screen.queryByTestId("journey-now")).toBeNull();
    expect(screen.queryByTestId("journey-all")).toBeNull();
    expect(screen.queryByTestId("change-country")).toBeNull();
    expect(screen.queryByTestId("hero-photo", { includeHiddenElements: true })).toBeNull();
  });

  it("пока «Главная» на экране, значки строки состояния светлые (фото под ними); уход возвращает цвет темы", async () => {
    const { setStatusBarStyle } = jest.requireMock("expo-status-bar") as { setStatusBarStyle: jest.Mock };
    setStatusBarStyle.mockClear();
    const { transport } = fakeTransport(homeHandlers("MY"));
    const { unmount } = await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("slot-news");
    expect(setStatusBarStyle).toHaveBeenLastCalledWith("light");
    await unmount();
    expect(setStatusBarStyle).toHaveBeenLastCalledWith("dark");
  });

  it("прокрутили шапку - под значками светлый лист, они цвета темы; вернулись к шапке - снова светлые (QA 30.11.2026)", async () => {
    const { setStatusBarStyle } = jest.requireMock("expo-status-bar") as { setStatusBarStyle: jest.Mock };
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("slot-news");
    // шапка 380 от верха списка: лист заходит на неё на 28 и начинается на 352; значки меняют цвет, когда подложка проявилась наполовину
    // (верх листа на 47 + 42 = 89 pt от верха экрана: пилюля шага, стоящая на 66 pt выше листа, уже наполовину ушла в строку состояния)
    await fireEvent(screen.getByTestId("home-screen"), "layout", layout(380));
    setStatusBarStyle.mockClear();
    const scrollTop = (y: number) => fireEvent.scroll(screen.getByTestId("screen-scroll"), { nativeEvent: { contentOffset: { y } } });
    await scrollTop(200);
    await scrollTop(262); // 262 + 89 < 352: подложка ещё не проявилась наполовину, под значками фото
    expect(setStatusBarStyle).not.toHaveBeenCalled();
    await scrollTop(263);
    expect(setStatusBarStyle).toHaveBeenLastCalledWith("dark");
    await scrollTop(700);
    await scrollTop(1400);
    expect(setStatusBarStyle).toHaveBeenCalledTimes(1); // строку трогают при смене, а не на каждое событие прокрутки
    await scrollTop(0);
    expect(setStatusBarStyle).toHaveBeenLastCalledWith("light");
    await scrollTop(-40); // «резинка» iPhone у верха: шапка по-прежнему под значками
    expect(setStatusBarStyle).toHaveBeenCalledTimes(2);
  });

  it("шапка выше (крупный шрифт, перенос): значки темнеют позже, по её настоящей высоте", async () => {
    const { setStatusBarStyle } = jest.requireMock("expo-status-bar") as { setStatusBarStyle: jest.Mock };
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("slot-news");
    await fireEvent(screen.getByTestId("home-screen"), "layout", layout(460));
    setStatusBarStyle.mockClear();
    const scrollTop = (y: number) => fireEvent.scroll(screen.getByTestId("screen-scroll"), { nativeEvent: { contentOffset: { y } } });
    await scrollTop(342);
    expect(setStatusBarStyle).not.toHaveBeenCalled();
    await scrollTop(343); // 460 - 28 - 89 = 343
    expect(setStatusBarStyle).toHaveBeenLastCalledWith("dark");
  });
});

describe("правило закрепления строки шага", () => {
  const base = { hasStrip: true, folded: false, rowHeight: 120, viewportHeight: 874 };

  it("закрепляется только у раскрытого пути и невысокой строки", () => {
    expect(rowPinned(base)).toBe(true);
    expect(rowPinned({ ...base, folded: true })).toBe(false); // свёрнутый путь: закреплять нечего
    expect(rowPinned({ ...base, hasStrip: false })).toBe(false); // строки нет
    expect(rowPinned({ ...base, rowHeight: 374 })).toBe(false); // 43% экрана
  });

  it("порог - доля экрана, ровно на пороге закреплена", () => {
    expect(PIN_MAX_SHARE).toBe(0.4);
    expect(rowPinned({ ...base, rowHeight: 874 * PIN_MAX_SHARE })).toBe(true);
    expect(rowPinned({ ...base, rowHeight: 874 * PIN_MAX_SHARE + 0.01 })).toBe(false);
    expect(rowPinned({ ...base, rowHeight: 300, viewportHeight: 600 })).toBe(false); // тот же рост на низком экране
  });

  it("высота строки или экрана ещё неизвестна (0, NaN) - закреплена: до первой раскладки решать нечем", () => {
    expect(rowPinned({ ...base, rowHeight: 0 })).toBe(true);
    expect(rowPinned({ ...base, viewportHeight: 0 })).toBe(true);
    expect(rowPinned({ ...base, rowHeight: Number.NaN })).toBe(true);
  });
});

describe("карточка пути из нескольких блоков", () => {
  it("места блоков: шапка сверху, строка и шаги ниже, последний закрывает рамку", () => {
    expect(journeyEdges({ strip: null, folded: true })).toEqual({ head: "only", now: "last", body: "last" });
    expect(journeyEdges({ strip: { kind: "complete", total: 3 }, folded: true })).toEqual({ head: "first", now: "last", body: "last" });
    expect(journeyEdges({ strip: { kind: "complete", total: 3 }, folded: false })).toEqual({ head: "first", now: "middle", body: "last" });
    // нет строки шага: у шапки и шагов места те же, строки в карточке просто нет
    expect(journeyEdges({ strip: null, folded: false })).toMatchObject({ head: "first", body: "last" });
  });

  it("рамка: боковые линии у всех, верх и скругление у первого, низ и скругление у последнего", () => {
    const edge = (kind: "only" | "first" | "middle" | "last") => cardEdge(lightTokens as never, "light", kind);
    expect(edge("first")).toMatchObject({ borderLeftWidth: 1, borderRightWidth: 1, borderTopWidth: 1, borderBottomWidth: 0, borderTopLeftRadius: 12, borderBottomLeftRadius: 0 });
    expect(edge("middle")).toMatchObject({ borderLeftWidth: 1, borderRightWidth: 1, borderTopWidth: 0, borderBottomWidth: 0, borderTopLeftRadius: 0, borderBottomRightRadius: 0 });
    expect(edge("last")).toMatchObject({ borderTopWidth: 0, borderBottomWidth: 1, borderTopRightRadius: 0, borderBottomRightRadius: 12 });
    expect(edge("only")).toMatchObject({ borderTopWidth: 1, borderBottomWidth: 1, borderTopLeftRadius: 12, borderBottomRightRadius: 12 });
    expect(cardEdge(lightTokens as never, "dark", "first").boxShadow).toBeUndefined(); // в тёмной теме тени у карточек нет
    expect(cardEdge(lightTokens as never, "light", "first").boxShadow).toBe(lightTokens.shadowCard);
  });

  it("на экране путь - одна карточка листа: скругление 22 и тень, рамки нет; у шагов внутри ни рамки, ни тени", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await fireEvent.press(await screen.findByTestId("journey-now"));
    const body = await screen.findByTestId("journey-body");
    expect(flat(screen.getByTestId("journey"))).toMatchObject({ borderRadius: 22, backgroundColor: lightTokens.surface, boxShadow: lightTokens.shadowCard, overflow: "hidden" });
    expect(flat(screen.getByTestId("journey")).borderWidth).toBeUndefined();
    expect(flat(body)).toMatchObject({ borderLeftWidth: 0, borderRightWidth: 0, borderTopWidth: 0, borderBottomWidth: 0, boxShadow: undefined });
  });
});

describe("шапка на фото и плашка", () => {
  it("фото столицы под тёмным градиентом снизу; красных пятен и знака EVO у новой шапки нет", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("hero-photo", { includeHiddenElements: true });
    expect(screen.getByTestId("hero-gradient", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId("hero-wash", { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByTestId("hero-mark", { includeHiddenElements: true })).toBeNull();
  });

  it("плашка без страны ровная: графит токена, без пятен, знака и тени", async () => {
    const { transport } = fakeTransport(homeHandlers("MY", { student_country_choice_v1: { country: null, source: "none", savedAt: null } }));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByText("Выберите страну");
    expect(flat(screen.getByTestId("home-hero"))).toMatchObject({ backgroundColor: lightTokens.heroBg, overflow: "hidden" });
    expect(flat(screen.getByTestId("home-hero")).boxShadow).toBeUndefined();
    expect(screen.queryByTestId("hero-wash", { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByTestId("hero-gradient", { includeHiddenElements: true })).toBeNull();
  });

  it("сверху знак EVO на тёмном (30 pt) и колокольчик в белом круге 44", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("hero-sub");
    expect(flat(screen.getByTestId("hero-logo", { includeHiddenElements: true })).height).toBe(30);
    expect(flat(screen.getByTestId("hero-bell"))).toMatchObject({ width: 44, height: 44, borderRadius: 22, backgroundColor: lightTokens.surface });
    expect(screen.getByTestId("notification-bell").props.accessibilityRole).toBe("link");
  });

  it("approved: ленты «Что нового» нет - колокольчика в шапке нет, знак EVO на месте (как у прежней верхней полосы)", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport, { tier: "approved" }));
    await screen.findByTestId("hero-sub");
    expect(screen.queryByTestId("hero-bell", { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByTestId("notification-bell", { includeHiddenElements: true })).toBeNull();
    expect(flat(screen.getByTestId("hero-logo", { includeHiddenElements: true })).height).toBe(30);
  });

  it("заголовок пути для читалки: «Путь поступления: страна» скрытым заголовком, приветствие остаётся единственным видимым", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    const heading = await screen.findByTestId("journey-heading");
    expect(heading).toHaveTextContent("Путь поступления: Малайзия");
    expect(heading.props.accessibilityRole).toBe("header");
    expect(flat(heading)).toMatchObject({ position: "absolute", width: 1, height: 1, color: "transparent" });
  });

  it("приветствие первым в дереве читалки, затем заголовок пути (веб: h1 приветствия, затем скрытый h2)", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    const heading = await screen.findByTestId("journey-heading");
    const headers = screen.getAllByRole("header", { includeHiddenElements: true });
    expect(headers[0]).toHaveTextContent("Здравствуйте, Тест Студентов");
    expect(headers[1]).toBe(heading);
    // и по месту на экране заголовок не выше приветствия: он стоит у нижнего края блока приветствия, а не в углу шапки
    expect(flat(heading)).toMatchObject({ position: "absolute", left: 0, bottom: 0 });
    expect(flat(heading).top).toBeUndefined();
  });

  it.each([
    ["MY", "с фото столицы"],
    ["CN", "без фото (плашка)"],
  ])("низ шапки одинаков, %s: когда фото приходит позже индекса каталога, шапка не вырастает; лист заходит на запас под текстом", async (country) => {
    const { transport } = fakeTransport(homeHandlers(country));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("hero-sub");
    expect(flat(screen.getByTestId("hero-content"))).toMatchObject({ paddingBottom: SHEET_OVERLAP + 18 });
    expect(flat(screen.getByTestId("home-hero")).minHeight).toBeGreaterThanOrEqual(360);
  });

  it("после сохранения страны читалка называет новый заголовок пути; тот же выбор ничего не объявляет", async () => {
    let choice: unknown = saved("MY");
    const { transport } = fakeTransport(
      homeHandlers("MY", {
        student_country_choice_v1: () => choice,
        set_student_country_choice_v1: (args: Record<string, unknown> | undefined) => (choice = saved(args?.p_country as string)),
      }),
    );
    await renderPortal(<HomeScreen />, testApi(transport));
    await fireEvent.press(await screen.findByTestId("change-country"));
    await fireEvent.press(await screen.findByTestId("country-AE"));
    await waitFor(() => expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith("Путь поступления: ОАЭ"));
    expect(screen.getByTestId("journey-heading")).toHaveTextContent("Путь поступления: ОАЭ");
    (AccessibilityInfo.announceForAccessibility as jest.Mock).mockClear();
    await fireEvent.press(screen.getByTestId("change-country"));
    await fireEvent.press(await screen.findByTestId("country-AE")); // та же страна: запись не идёт, объявлять нечего
    await waitFor(() => expect(screen.queryByTestId("country-AE")).toBeNull());
    expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled();
  });

  it("«Пока не решил»: заголовок пути без названия страны", async () => {
    const { transport } = fakeTransport(homeHandlers("UNDECIDED"));
    await renderPortal(<HomeScreen />, testApi(transport));
    expect(await screen.findByTestId("journey-heading")).toHaveTextContent(/^Путь поступления$/);
  });
});

describe("пилюля «N из M» ведёт к текущему шагу", () => {
  const stepsLabel = getPortalStrings("timeline", "ru").stepsLabel;
  /** Раскладка открытой карточки пути: место карточки в списке, шагов в карточке, списка в шагах и текущего шага. */
  async function placeSteps(card: number, body: number, list: number, step: number) {
    await fireEvent(await screen.findByTestId("journey"), "layout", layout(900, card));
    await fireEvent(screen.getByTestId("journey-body"), "layout", layout(700, body));
    await fireEvent(screen.getByLabelText(stepsLabel), "layout", layout(500, list));
    await fireEvent(screen.getByTestId("step-my-2-documents"), "layout", layout(120, step));
  }

  it("раскрывает путь и текущий шаг и прокручивает к нему: место карточки, шагов в ней, списка, шага и 12 px", async () => {
    setReducedMotionForTests(false); // плавная прокрутка; при «Уменьшить движение» она мгновенная (тест ниже)
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await fireEvent.press(await screen.findByTestId("journey-now"));
    // шаги появились: карточка, шаги в ней, список и сам шаг получают место; прокрутка ждёт места шага
    await fireEvent(await screen.findByTestId("journey"), "layout", layout(900, 360));
    await fireEvent(screen.getByTestId("journey-body"), "layout", layout(700, 56));
    await fireEvent(screen.getByLabelText(stepsLabel), "layout", layout(500, 60));
    expect(scrollTo).not.toHaveBeenCalled();
    await fireEvent(screen.getByTestId("step-my-2-documents"), "layout", layout(120, 120));
    // 360 (карточка) + 56 (шаги в ней) + 60 (список) + 120 (шаг) - 12
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ y: 584, animated: true }));
    expect(screen.getByTestId("step-toggle-my-2-documents").props.accessibilityState).toMatchObject({ expanded: true });
  });

  it("место шагов не зависит от того, какое событие раскладки пришло первым: шаги раньше карточки", async () => {
    setReducedMotionForTests(false);
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await fireEvent.press(await screen.findByTestId("journey-now"));
    await fireEvent(await screen.findByTestId("journey-body"), "layout", layout(700, 56));
    await fireEvent(screen.getByTestId("journey"), "layout", layout(900, 360));
    await fireEvent(screen.getByLabelText(stepsLabel), "layout", layout(500, 60));
    await fireEvent(screen.getByTestId("step-my-2-documents"), "layout", layout(120, 120));
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ y: 584, animated: true }));
  });

  it("путь уже на экране - прокрутка сразу, без ожидания раскладки", async () => {
    setReducedMotionForTests(false);
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await fireEvent.press(await screen.findByTestId("journey-now"));
    await placeSteps(360, 56, 60, 120);
    await waitFor(() => expect(scrollTo).toHaveBeenCalled());
    scrollTo.mockClear();
    await fireEvent.press(screen.getByTestId("journey-now"));
    expect(scrollTo).toHaveBeenCalledWith({ y: 584, animated: true });
  });

  it("при «Уменьшить движение» прокрутка к текущему шагу мгновенная (веб: `behavior: auto`)", async () => {
    setReducedMotionForTests(true);
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await fireEvent.press(await screen.findByTestId("journey-now"));
    await placeSteps(360, 56, 60, 120);
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ y: 584, animated: false }));
  });

  it("шаг у самого верха не уходит в минус", async () => {
    setReducedMotionForTests(false);
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await fireEvent.press(await screen.findByTestId("journey-now"));
    await placeSteps(0, 0, 0, 10);
    await waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: true }));
  });

  it("«Все шаги» (без прогресса) ведёт к карточке пути, когда её место известно", async () => {
    setReducedMotionForTests(false);
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport, { tier: "approved" }));
    await fireEvent.press(await screen.findByTestId("journey-all"));
    expect(scrollTo).not.toHaveBeenCalled();
    await fireEvent(await screen.findByTestId("journey"), "layout", layout(900, 360));
    expect(scrollTo).toHaveBeenCalledWith({ y: 360, animated: true });
    // путь уже открыт: пилюля ведёт к нему сразу
    scrollTo.mockClear();
    await fireEvent.press(screen.getByTestId("journey-all"));
    expect(scrollTo).toHaveBeenCalledWith({ y: 360, animated: true });
  });
});

describe("«Свернуть» возвращает экран к карточке пути", () => {
  // QA 25.11.2026: «Свернуть» глубоко в пути оставляло прежний сдвиг прокрутки, и экран оказывался на ~1500 pt ниже карточки:
  // шаги пропали, а сдвиг остался. Ревью: у самого верха страницы возврат сдвигал страницу, поэтому возвращаем только когда экран
  // ниже верха карточки. В новом виде путь открывает пилюля шапки, сворачивает «Свернуть» в карточке пути.
  /** Открыть путь пилюлей и сообщить карточке её место в списке экрана. */
  async function openAt(y: number, pill = "journey-now") {
    await fireEvent.press(await screen.findByTestId(pill));
    await fireEvent(await screen.findByTestId("journey"), "layout", layout(900, y));
    scrollTo.mockClear();
  }
  /** Прокрутка списка: верх окна стоит на `y` пунктов от начала содержимого. */
  const scrollTop = (y: number) => fireEvent.scroll(screen.getByTestId("screen-scroll"), { nativeEvent: { contentOffset: { y } } });

  it("свернули глубоко в пути - экран сразу, без анимации, встаёт на верх карточки", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await openAt(360);
    await scrollTop(1500); // ушли вглубь пути
    await fireEvent.press(screen.getByTestId("journey-fold"));
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ y: 360, animated: false });
    await waitFor(() => expect(screen.queryByTestId("journey-body")).toBeNull());
  });

  it("экран на карточке или выше неё (в том числе отрицательный сдвиг iPhone) - «Свернуть» его не двигает", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    const foldAt = async (y: number) => {
      await openAt(360);
      await scrollTop(y);
      await fireEvent.press(screen.getByTestId("journey-fold"));
      const called = scrollTo.mock.calls.length;
      await waitFor(() => expect(screen.queryByTestId("journey-body")).toBeNull());
      return called;
    };
    expect(await foldAt(0)).toBe(0); // страница у самого верха: двигать нечего
    expect(await foldAt(-30)).toBe(0); // «резинка» iPhone: сдвиг отрицательный
    expect(await foldAt(360)).toBe(0); // ровно на верху карточки
    expect(await foldAt(360.5)).toBe(1); // чуть ниже карточки: возвращаем
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 360, animated: false });
  });

  it("верх карточки выше края (минус от раскладки): возврат не уходит в минус", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await openAt(-3);
    await scrollTop(300);
    await fireEvent.press(screen.getByTestId("journey-fold"));
    expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: false });
  });

  it("место карточки ещё не известно (раскладки не было): путь сворачивается без прокрутки", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await fireEvent.press(await screen.findByTestId("journey-now"));
    await screen.findByTestId("journey-body");
    await scrollTop(300);
    await fireEvent.press(screen.getByTestId("journey-fold"));
    await waitFor(() => expect(screen.queryByTestId("journey-body")).toBeNull());
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("положение прокрутки не знают, пока список не прокручивали: считается верх страницы, прокрутки нет", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await openAt(360);
    await fireEvent.press(screen.getByTestId("journey-fold")); // событий прокрутки не было
    await waitFor(() => expect(screen.queryByTestId("journey-body")).toBeNull());
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("без строки шага (approved) «Свернуть» тоже возвращает к карточке, если экран ниже неё", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport, { tier: "approved" }));
    await openAt(320, "journey-all");
    await scrollTop(900);
    await fireEvent.press(screen.getByTestId("journey-fold"));
    expect(scrollTo).toHaveBeenCalledWith({ y: 320, animated: false });
  });

  it("список сообщает положение прокрутки: событие каждые 16 мс, обработчик только у экрана, которому он нужен", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    const scroll = await screen.findByTestId("screen-scroll");
    expect(scroll.props.scrollEventThrottle).toBe(16);
    expect(typeof scroll.props.onScroll).toBe("function");
  });
});

describe("блоки входят по очереди", () => {
  it("дело, даты, «Мой список», «Что нового», CSCA - с шагом stagger; задача EVO не входит; блок скрыт до своей очереди", async () => {
    setReducedMotionForTests(false);
    const start = jest.fn();
    const timing = jest.spyOn(Animated, "timing").mockImplementation(() => ({ start, stop: jest.fn(), reset: jest.fn() }) as never);
    const { transport } = fakeTransport(homeHandlers("CN"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("slot-csca");
    // порядок входа - по слотам веба, а не по месту на экране
    const enters = timing.mock.calls.map((call) => call[1] as Animated.TimingAnimationConfig).filter((config) => config.duration === lightTokens.motionBase);
    const delays = new Set(enters.map((config) => config.delay));
    for (const slot of [0, 1, 2, 3, 4]) expect(delays.has(slot * lightTokens.stagger)).toBe(true);
    expect(flat(screen.getByTestId("slot-dates")).opacity).toBe(0);
    expect(flat(screen.getByTestId("slot-evo")).opacity).toBeUndefined(); // обычный блок, без входа
  });

  it("при «Уменьшить движение» всё стоит на месте сразу", async () => {
    moveNow("2026-09-08T05:00:00Z");
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("slot-dates");
    expect(flat(screen.getByTestId("slot-dates")).opacity).toBe(1);
  });
});
