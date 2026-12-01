// Шапка «Главной» (веб #1489, новый вид 30.11.2026): фото столицы с «©», «страна · набор» (открывает смену страны), отсчёт до
// ближайшей даты крупным числом, белая пилюля шага, графитовая плашка без фото и без страны, светлая и тёмная темы.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { router } from "expo-router";
import { Linking } from "react-native";
import { homeDayMonth } from "@web/lib/portal/home-dates";
import { formatPortalString, getPortalStrings } from "@web/lib/portal/i18n";

import { HomeScreen } from "@/features/home/HomeScreen";
import { darkTokens, lightTokens } from "@/theme/tokens.generated";
import { setReducedMotionForTests } from "@/ui/motion";
import { OVERVIEW_ROW_EMPTY, SLOT_ID } from "@/test-fixtures/rpc-rows";
import { homeHandlers, moveNow, restoreNow, setNow } from "@/test-fixtures/home";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { failure, fakeTransport } from "@/test-fixtures/universities";
import { cityRow, indexBody, uniRow } from "@/test-fixtures/university-index";

jest.mock("@/config", () => ({ getConfig: () => ({ supabaseUrl: "http://localhost:46421", supabasePublishableKey: "k", portalBaseUrl: "http://localhost:46430" }) }));
jest.mock("expo-router", () => ({ router: { navigate: jest.fn() }, useLocalSearchParams: jest.fn(() => ({})) }));
jest.mock("expo-file-system", () => jest.requireActual("@/test-fixtures/memory-file-system").memoryFileSystem());

const navigate = router.navigate as jest.Mock;
const uriOf = (node: { props: unknown }) => [(node.props as { source: { uri: string } | { uri: string }[] }).source].flat()[0].uri;
const flat = (node: { props: { style?: unknown } }) => Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean)) as Record<string, unknown>;

type JsonNode = { props?: { testID?: string }; children?: (JsonNode | string)[] | null };
/** Есть ли в поддереве узел с таким `testID`. */
function containsTestId(node: JsonNode | string, testID: string): boolean {
  return typeof node !== "string" && (node.props?.testID === testID || (node.children ?? []).some((child) => containsTestId(child, testID)));
}
/** Самая глубокая колонка, у которой в разных детях лежат оба узла: общий предок двух элементов. */
function columnOf(tree: unknown, first: string, second: string): JsonNode | null {
  const roots = ([] as unknown[]).concat(tree) as JsonNode[];
  for (const node of roots) {
    const children = (node.children ?? []).filter((child): child is JsonNode => typeof child !== "string");
    for (const child of children) {
      const deeper = columnOf(child, first, second);
      if (deeper) return deeper;
    }
    const holders = children.filter((child) => containsTestId(child, first) || containsTestId(child, second));
    if (holders.length >= 2 && holders.some((child) => containsTestId(child, first)) && holders.some((child) => containsTestId(child, second))) return node;
  }
  return null;
}

beforeEach(async () => {
  jest.requireMock("expo-file-system").__files.clear(); // копия индекса каталога с диска не переходит между тестами
  await AsyncStorage.clear();
  navigate.mockClear();
  setNow("2026-09-08T05:00:00Z");
});
afterEach(restoreNow);

describe("шапка на фото столицы", () => {
  it("фото города-столицы из нашего бакета, подпись автора по «©», приветствие и «страна · набор» поверх", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    const photo = await screen.findByTestId("hero-photo", { includeHiddenElements: true });
    // Куала-Лумпур - столица Малайзии: копия нужной ширины из бакета каталога, без похода на чужие сайты
    expect(uriOf(photo)).toMatch(/^http:\/\/localhost:46421\/storage\/v1\/render\/image\/public\/portal-university-photos\/geography\/cities\/kuala-lumpur-0123456789ab\.jpg\?width=\d+/);
    expect(within(screen.getByTestId("home-hero")).getByText("Здравствуйте, Тест Студентов")).toBeTruthy();
    expect(screen.getByTestId("hero-sub")).toHaveTextContent(/^Малайзия · /);
    // фото не читается экранной читалкой: это декор, название страны уже в тексте
    expect(photo.props.accessibilityElementsHidden).toBe(true);
    // «©» сворачивается; по нажатию - автор, источник и лицензия, ссылка ведёт на страницу файла
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    expect(screen.queryByTestId("hero-credit-text")).toBeNull();
    await fireEvent.press(screen.getByTestId("hero-credit"));
    const line = screen.getByTestId("hero-credit-text");
    expect(within(line).getByText("Фото: Автор Тестов, Wikimedia Commons, CC BY 4.0")).toBeTruthy();
    await fireEvent.press(line);
    expect(open).toHaveBeenCalledWith("https://commons.wikimedia.org/wiki/File:Test.jpg");
    open.mockRestore();
  });

  it("раскрытая подпись «©» не закрывает пилюлю шага: стоит в потоке под ней, а кнопка «©» лежит справа от пилюли", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("hero-photo", { includeHiddenElements: true });
    // кнопка «©» - справа внизу колонки текста, на уровне пилюли (пилюля 48, кнопка 44), а пилюля не заходит под неё
    const button = screen.getByTestId("hero-credit");
    expect(flat(button)).toMatchObject({ position: "absolute", right: -10, bottom: 2, width: 44, height: 44 });
    expect(flat(screen.getByTestId("journey-now").parent!).paddingRight).toBe(44);
    await fireEvent.press(button);
    const text = screen.getByTestId("hero-credit-text");
    // подпись не абсолютная и не лежит ни в одном абсолютном блоке до самой шапки: она в потоке, значит не поверх чего-либо
    expect(flat(text).position).toBeUndefined();
    let ancestors = 0;
    for (let node = text.parent; node && node.props.testID !== "home-hero"; node = node.parent) {
      expect(flat(node).position).not.toBe("absolute"); // `flat` сворачивает и стили-массивы
      ancestors += 1;
    }
    expect(ancestors).toBeGreaterThan(0); // обход действительно прошёл по предкам, а не стоял на месте
    // и она идёт в колонке шапки ПОСЛЕ пилюли шага, а пилюля - после приветствия, страны и отсчёта
    const column = columnOf(screen.toJSON(), "journey-now", "hero-credit-text");
    expect(column).not.toBeNull();
    const children = column!.children as JsonNode[];
    const at = (testID: string) => children.findIndex((child) => containsTestId(child, testID));
    expect(at("hero-credit-text")).toBeGreaterThan(at("journey-now"));
    expect(at("journey-now")).toBeGreaterThan(at("change-country"));
    expect(at("change-country")).toBe(at("hero-countdown"));
    // повторное нажатие сворачивает подпись, шапка возвращается к прежней высоте
    await fireEvent.press(button);
    expect(screen.queryByTestId("hero-credit-text")).toBeNull();
    expect(screen.getByTestId("hero-credit").props.accessibilityState).toMatchObject({ expanded: false });
  });

  it("строка «страна · набор ⌄» - кнопка смены страны: открывает выбор под шапкой и закрывает его", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    const line = await screen.findByTestId("change-country");
    expect(line.props.accessibilityRole).toBe("button");
    expect(line.props.accessibilityLabel).toMatch(/^Малайзия · .+\. Сменить страну$/);
    expect(line.props.accessibilityState).toMatchObject({ expanded: false });
    expect(within(line).getByTestId("hero-sub")).toHaveTextContent(/^Малайзия · /);
    await fireEvent.press(line);
    expect(await screen.findByTestId("country-picker")).toBeTruthy();
    expect(screen.getByTestId("change-country").props.accessibilityState).toMatchObject({ expanded: true });
    await fireEvent.press(screen.getByTestId("change-country"));
    await waitFor(() => expect(screen.queryByTestId("country-picker")).toBeNull());
  });

  it("«Пока не решил»: строки страны нет, на её месте «Сменить страну» - выбор страны остаётся доступен", async () => {
    const { transport } = fakeTransport(homeHandlers("UNDECIDED"));
    await renderPortal(<HomeScreen />, testApi(transport));
    const line = await screen.findByTestId("change-country");
    expect(screen.queryByTestId("hero-sub")).toBeNull();
    expect(within(line).getByText("Сменить страну")).toBeTruthy();
    await fireEvent.press(line);
    expect(await screen.findByTestId("country-picker")).toBeTruthy();
  });

  it("копия не загрузилась - оригинал; и он не загрузился - тёмная плашка без «©»", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    const first = await screen.findByTestId("hero-photo", { includeHiddenElements: true });
    expect(uriOf(first)).toContain("/render/image/public/");
    await fireEvent(first, "error", { nativeEvent: { error: "load failed" } });
    const second = await screen.findByTestId("hero-photo", { includeHiddenElements: true });
    expect(uriOf(second)).toBe("http://localhost:46421/storage/v1/object/public/portal-university-photos/geography/cities/kuala-lumpur-0123456789ab.jpg");
    await fireEvent(second, "error", { nativeEvent: { error: "load failed" } });
    await waitFor(() => expect(screen.queryByTestId("hero-photo", { includeHiddenElements: true })).toBeNull());
    expect(screen.queryByTestId("hero-credit")).toBeNull();
    // шапка осталась: текст, «Сменить страну» и строка шага на месте
    expect(screen.getByText("Здравствуйте, Тест Студентов")).toBeTruthy();
    expect(screen.getByTestId("change-country")).toBeTruthy();
    expect(screen.getByTestId("journey-now")).toBeTruthy();
  });

  it.each([
    [false, 150],
    [true, 0],
  ])("«Уменьшить движение» = %s: фото появляется за %s мс (веб: `prefers-reduced-motion`)", async (reduced, duration) => {
    setReducedMotionForTests(reduced);
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    // expo-image принимает число миллисекунд и отдаёт нативному слою `{ duration }`
    expect((await screen.findByTestId("hero-photo", { includeHiddenElements: true })).props.transition).toEqual({ duration });
    setReducedMotionForTests(true);
  });

  it("фото не загрузилось - потянуть вниз даёт ему ещё одну попытку (веб: перезагрузка страницы)", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    const first = await screen.findByTestId("hero-photo", { includeHiddenElements: true });
    await fireEvent(first, "error", { nativeEvent: { error: "load failed" } });
    const second = await screen.findByTestId("hero-photo", { includeHiddenElements: true });
    await fireEvent(second, "error", { nativeEvent: { error: "load failed" } });
    await waitFor(() => expect(screen.queryByTestId("hero-photo", { includeHiddenElements: true })).toBeNull());
    await act(async () => {
      screen.getByTestId("screen-scroll").props.refreshControl.props.onRefresh();
    });
    // снова копия нужной ширины, а не оригинал: попытка начинается сначала
    const again = await screen.findByTestId("hero-photo", { includeHiddenElements: true });
    expect(uriOf(again)).toContain("/render/image/public/");
    expect(screen.getByTestId("hero-credit")).toBeTruthy();
  });

  it("Китай: кампус в Сямэне из сборки (макет B), даже когда фото столицы в каталоге нет; «©» с автором кадра", async () => {
    const { transport } = fakeTransport(homeHandlers("CN"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("hero-sub");
    const photo = screen.getByTestId("hero-photo", { includeHiddenElements: true });
    // кадр из сборки (файл обзора CSCA), а не адрес каталога
    expect(JSON.stringify(photo.props.source)).toContain("campus-xiamen");
    expect(screen.getByTestId("hero-credit")).toBeTruthy();
    expect(screen.getByTestId("hero-sub")).toHaveTextContent(/^Китай · набор на сентябрь 2027 года$/);
  });

  it("Китай: кадр кампуса не загрузился - шапка без фото (у Китая в тестовом каталоге нет ни Пекина, ни фото страны)", async () => {
    const { transport } = fakeTransport(homeHandlers("CN"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("hero-sub");
    await fireEvent(screen.getByTestId("hero-photo", { includeHiddenElements: true }), "error", { nativeEvent: { error: "load failed" } });
    expect(screen.queryByTestId("hero-photo", { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByTestId("hero-credit")).toBeNull();
  });

  it("Китай: кадр кампуса не загрузился, а Пекин с фото в каталоге есть - шапка берёт фото Пекина с «©», а не остаётся без фото", async () => {
    // Город без вузов разбор индекса отбрасывает: у Пекина в каталоге есть вуз.
    const index = indexBody();
    index.cities.push(cityRow("beijing", "CN", "Пекин", "Бээжин", 1));
    index.universities.push(uniRow(9, "Пекинский институт", "CN", { cityKey: "beijing" }));
    const { transport } = fakeTransport(homeHandlers("CN", { student_university_index_v1: index }));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("hero-sub");
    const campus = screen.getByTestId("hero-photo", { includeHiddenElements: true });
    expect(JSON.stringify(campus.props.source)).toContain("campus-xiamen");
    await fireEvent(campus, "error", { nativeEvent: { error: "load failed" } });
    const capital = await screen.findByTestId("hero-photo", { includeHiddenElements: true });
    expect(uriOf(capital)).toContain("/portal-university-photos/geography/cities/beijing-0123456789ab.jpg");
    expect(screen.getByTestId("hero-credit")).toBeTruthy();
  });

  it("индекс каталога не прочитался - шапка без фото, страница не падает", async () => {
    const { transport } = fakeTransport(homeHandlers("MY", { student_university_index_v1: failure(null, 503) }));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("hero-sub");
    await screen.findByTestId("case-open");
    expect(screen.queryByTestId("hero-photo", { includeHiddenElements: true })).toBeNull();
    expect(screen.getByTestId("journey-now")).toBeTruthy(); // путь на месте: пилюля шага есть
  });

  it("без страны - графитовая плашка с приветствием и отсчётом, фото, «©» и пилюли нет", async () => {
    const { transport } = fakeTransport(homeHandlers("MY", { student_country_choice_v1: { country: null, source: "none", savedAt: null } }));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByText("Выберите страну");
    expect(screen.getByTestId("home-hero")).toBeTruthy();
    expect(screen.queryByTestId("hero-photo", { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByTestId("hero-sub")).toBeNull();
    expect(await screen.findByTestId("hero-countdown")).toBeTruthy(); // отсчёт есть и у тёмной плашки (веб #1489)
    expect(screen.queryByTestId("change-country")).toBeNull(); // выбор страны - карточкой на листе
    expect(screen.queryByTestId("journey-now")).toBeNull();
  });
});

describe("приветствие", () => {
  it("два ряда, дальше шрифт ужимается, но не мельче 60%: длинное слово не рвётся посреди (QA, «Сопровождаемы / й» при крупном шрифте)", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    const greeting = await screen.findByText("Здравствуйте, Тест Студентов");
    expect(greeting.props.accessibilityRole).toBe("header");
    expect(greeting.props.numberOfLines).toBe(2);
    expect(greeting.props.adjustsFontSizeToFit).toBe(true);
    expect(greeting.props.minimumFontScale).toBe(0.6);
    // шрифт системы растёт не больше, чем на 20%: заголовок не вытесняет остальную шапку
    expect(greeting.props.maxFontSizeMultiplier).toBe(1.2);
    // макет: 24 pt жирным, белым на фото в обеих темах
    expect(flat(greeting)).toMatchObject({ fontSize: 24, color: lightTokens.heroInk });
  });

  it("у тёмной плашки без страны приветствие устроено так же", async () => {
    const { transport } = fakeTransport(homeHandlers("MY", { student_country_choice_v1: { country: null, source: "none", savedAt: null } }));
    await renderPortal(<HomeScreen />, testApi(transport));
    const greeting = await screen.findByText("Здравствуйте, Тест Студентов");
    expect(greeting.props).toMatchObject({ numberOfLines: 2, adjustsFontSizeToFit: true, minimumFontScale: 0.6, maxFontSizeMultiplier: 1.2 });
  });

  // QA 30.11.2026: в кыргызском «Кытай · 2027-жылдын сентябрындагы кабыл алуу» переносится, и прежняя строка высотой 44 с полями
  // -8 поднимала две строки текста на приветствие - четыре строки читались одним блоком.
  it("«страна · набор» в две строки (кыргызский) не наезжает на приветствие: запас до 44 - отступы вокруг текста", async () => {
    const { transport } = fakeTransport(homeHandlers("CN"));
    await renderPortal(<HomeScreen />, testApi(transport), "ky");
    const line = await screen.findByTestId("change-country");
    const lineHeight = flat(within(line).getByTestId("hero-sub")).lineHeight as number; // 15 pt, интерлиньяж 1.45
    const style = flat(line);
    // одна строка с отступами - та же цель нажатия 44
    expect(style.minHeight).toBe(44);
    expect(lineHeight + 2 * (style.paddingVertical as number)).toBeCloseTo(44);
    // текст начинается на верхнем отступе, а не по центру высоты 44: промежуток колонки, поле и отступ отделяют его от приветствия
    // одинаково при одной и двух строках (перенос растит строку вниз)
    const clearance = (flat(line.parent!).gap as number) + (style.marginVertical as number) + (style.paddingVertical as number);
    expect(clearance).toBeCloseTo(4 - 8 + (44 - lineHeight) / 2);
    expect(clearance).toBeGreaterThan(0);
  });
});

describe("отсчёт до ближайшей даты", () => {
  it("число дней, «дней до 12 сент.» и само дело; вся плашка ведёт к делу", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    const count = await screen.findByTestId("hero-countdown");
    expect(within(count).getByText("4", { includeHiddenElements: true })).toBeTruthy();
    expect(within(count).getByText("дня до 12 сент.", { includeHiddenElements: true })).toBeTruthy();
    expect(within(count).getByText("Замените документ: Паспорт", { includeHiddenElements: true })).toBeTruthy();
    // читалка слышит одну фразу: «4 дня до: дело, полная дата»
    expect(count.props.accessibilityLabel).toBe("4 дня до: Замените документ: Паспорт, 12 сентября 2026 г.");
    await fireEvent.press(count);
    expect(navigate).toHaveBeenCalledWith(`/documents?focus=${SLOT_ID}`);
  });

  it("при крупном шрифте системы число растёт не больше, чем заголовок шапки, а подпись уходит под него, а не сжимается", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    const count = await screen.findByTestId("hero-countdown");
    expect(flat(count)).toMatchObject({ flexDirection: "row", flexWrap: "wrap" });
    const big = within(screen.getByTestId("hero-countdown-big", { includeHiddenElements: true })).getByText("4", { includeHiddenElements: true });
    expect(big.props.maxFontSizeMultiplier).toBe(1.2);
    // подпись держит свою ширину (не уже 180) и растягивается на остаток строки
    expect(flat(screen.getByTestId("hero-countdown-text", { includeHiddenElements: true }))).toMatchObject({ flexGrow: 1, flexShrink: 1, flexBasis: 180, minWidth: 0 });
  });

  it("слово «Просрочено» (на кыргызском длинное) тоже ограничено в росте и переносится вместе со строкой", async () => {
    moveNow("2026-09-20T05:00:00Z");
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport), "ky");
    const count = await screen.findByTestId("hero-countdown");
    const word = within(screen.getByTestId("hero-countdown-big", { includeHiddenElements: true })).getByText(getPortalStrings("home", "ky").heroOverdue, { includeHiddenElements: true });
    expect(word.props.maxFontSizeMultiplier).toBe(1.2);
    expect(flat(count).flexWrap).toBe("wrap");
  });

  it.each([
    ["2026-09-12T02:00:00Z", "Сегодня", "12 сент."], // 08:00 в Бишкеке, срок паспорта - 09:00 того же дня
    ["2026-09-11T05:00:00Z", "Завтра", "12 сент."],
  ])("при «сегодня» %s на месте числа стоит слово «%s» и дата «%s»", async (today, word, date) => {
    moveNow(today);
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    const count = await screen.findByTestId("hero-countdown");
    expect(within(count).getByText(word, { includeHiddenElements: true })).toBeTruthy();
    expect(within(count).getByText(date, { includeHiddenElements: true })).toBeTruthy();
  });

  it("просроченное дело важнее будущей даты: красная плашка «Просрочено» и ссылка на это дело", async () => {
    moveNow("2026-09-20T05:00:00Z"); // паспорт до 12.09 прошёл, платёж до 01.10 ещё впереди
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    const count = await screen.findByTestId("hero-countdown");
    expect(within(count).getByText("Просрочено", { includeHiddenElements: true })).toBeTruthy();
    expect(within(count).getByText("Замените документ: Паспорт", { includeHiddenElements: true })).toBeTruthy();
    expect(flat(screen.getByTestId("hero-countdown-big", { includeHiddenElements: true })).backgroundColor).toBe(lightTokens.brandRed);
    await fireEvent.press(count);
    expect(navigate).toHaveBeenCalledWith(`/documents?focus=${SLOT_ID}`);
  });

  // QA 25.11.2026: слово «Просрочено» рисовалось размером числа и занимало три четверти строки. Новый вид: число 72, слово 32.
  it.each([
    ["2026-09-08T05:00:00Z", "4", 72, 72 * 1.05], // число: крупно, интерлиньяж почти 1
    ["2026-09-12T02:00:00Z", "Сегодня", lightTokens.sizeDisplay, lightTokens.sizeDisplay * 1.2],
    ["2026-09-11T05:00:00Z", "Завтра", lightTokens.sizeDisplay, lightTokens.sizeDisplay * 1.2],
    ["2026-09-20T05:00:00Z", "Просрочено", lightTokens.sizeDisplay, lightTokens.sizeDisplay * 1.2],
  ])("при «сегодня» %s «%s» набрано размером %s, интерлиньяж %s: слово мельче числа", async (today, text, fontSize, lineHeight) => {
    moveNow(today);
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("hero-countdown");
    const big = within(screen.getByTestId("hero-countdown-big", { includeHiddenElements: true })).getByText(text, { includeHiddenElements: true });
    expect(flat(big)).toMatchObject({ fontSize, lineHeight, fontVariant: ["tabular-nums"] });
    // система не раздувает ни число, ни слово больше, чем на 20%: иначе при крупном шрифте плашка выходит за шапку
    expect(big.props.maxFontSizeMultiplier).toBe(1.2);
    expect(big.props.numberOfLines).toBeUndefined(); // «Просрочено» не обрезается
  });

  it("рядом с числом две строки: «дня до 12 сент.» 22 pt жирным и дело обычным текстом, обе шрифтом Golos, а не моноширинным", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    const count = await screen.findByTestId("hero-countdown");
    const line = within(count).getByText("дня до 12 сент.", { includeHiddenElements: true });
    expect(flat(line)).toMatchObject({ fontSize: 22, fontFamily: "GolosText-Bold" });
    const title = within(count).getByText("Замените документ: Паспорт", { includeHiddenElements: true });
    expect(String(flat(title).fontFamily)).toMatch(/^GolosText/);
    expect(String(flat(within(count).getByText("4", { includeHiddenElements: true })).fontFamily)).toBe("GolosText-Bold");
  });

  it("строка отсчёта переносится: дата и дело остаются рядом с числом, пока им хватает 180 pt, иначе уходят строкой ниже на всю ширину", async () => {
    moveNow("2026-09-20T05:00:00Z"); // просрочено: самая широкая плашка
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    const count = await screen.findByTestId("hero-countdown");
    expect(flat(count)).toMatchObject({ flexDirection: "row", flexWrap: "wrap", columnGap: 12 });
    const text = screen.getByTestId("hero-countdown-text", { includeHiddenElements: true });
    // столбец подписи растёт на остаток строки, сжимается и не требует меньше 180 pt; нулевой минимум - чтобы название не распирало шапку
    expect(flat(text)).toMatchObject({ flexGrow: 1, flexShrink: 1, flexBasis: 180, minWidth: 0 });
    // название дела не длиннее двух строк, дата - над ним
    expect(within(text).getByText("Замените документ: Паспорт", { includeHiddenElements: true }).props.numberOfLines).toBe(2);
  });

  it("дат на 60 дней нет - отсчёта нет", async () => {
    const { transport } = fakeTransport(homeHandlers("MY", { student_portal_overview_v2: [OVERVIEW_ROW_EMPTY], student_portal_finance_v2: [], student_university_favorites_v1: [] }));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByText("Дат пока нет");
    expect(screen.queryByTestId("hero-countdown")).toBeNull();
  });

  it("кыргызский: слова отсчёта из общего словаря", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport), "ky");
    const count = await screen.findByTestId("hero-countdown");
    const home = getPortalStrings("home", "ky");
    expect(within(count).getByText("4", { includeHiddenElements: true })).toBeTruthy();
    // строка отсчёта по шаблону кыргызского словаря: «{дата} · {слово}»
    const line = formatPortalString(home.heroCountdownLine, { word: home["heroDays.few"], date: homeDayMonth("2026-09-12", "ky") });
    expect(within(count).getByText(line, { includeHiddenElements: true })).toBeTruthy();
    expect(line).toContain(home["heroDays.few"]);
  });
});

describe("светлая и тёмная тема", () => {
  it("шапка одинакова в обеих темах (графит с белым текстом, белая пилюля), лист и карточки берут токены темы", async () => {
    await AsyncStorage.setItem("evo.theme", "dark");
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("hero-sub");
    await waitFor(() => expect(flat(screen.getByTestId("home-sheet-edge", { includeHiddenElements: true })).backgroundColor).toBe(darkTokens.bg));
    // шапка: графит и белая пилюля не зависят от темы
    expect(flat(screen.getByTestId("home-hero")).backgroundColor).toBe(darkTokens.heroBg);
    expect(flat(screen.getByTestId("journey-now"))).toMatchObject({ backgroundColor: darkTokens.heroInk, minHeight: 48, borderRadius: 24 });
    expect(flat(screen.getByTestId("journey-chip", { includeHiddenElements: true })).backgroundColor).toBe(darkTokens.heroBg);
    // колокольчик - на круге поверхности темы
    expect(flat(screen.getByTestId("hero-bell")).backgroundColor).toBe(darkTokens.surface);
    // путь раскрыт - карточка цвета тёмной темы и без тени
    await fireEvent.press(screen.getByTestId("journey-now"));
    const card = await screen.findByTestId("journey");
    expect(flat(card).backgroundColor).toBe(darkTokens.surface);
    expect(flat(card).boxShadow).toBeUndefined();
    expect(darkTokens.heroBg).toBe(lightTokens.heroBg);
    expect(darkTokens.surface).not.toBe(lightTokens.surface);
  });
});
