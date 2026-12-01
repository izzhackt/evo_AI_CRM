// Новый вид «Университетов» («Живой EVO», 30.11.2026) и простейший UX (замечание владельца 01.12.2026): корень раздела как у других
// разделов («‹ Ещё», крупный заголовок) со строкой «Избранное» и без вводной строки; шапка страны с «Все страны» у названия; заголовки
// групп с числом; пустая страна и факт города - белыми карточками без пояснений; варианты подбора без красной заливки выбранного.
import { fireEvent, screen, within } from "@testing-library/react-native";
import { router } from "expo-router";
import { Linking, StyleSheet } from "react-native";

import { CityScreen } from "@/features/universities/CityScreen";
import { CountryScreen } from "@/features/universities/CountryScreen";
import { UniversitiesScreen } from "@/features/universities/UniversitiesScreen";
import { UniversityScreen } from "@/features/universities/UniversityScreen";
import { detailBody, twelvePrograms } from "@/test-fixtures/programs";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { fakeTransport, uuidN } from "@/test-fixtures/universities";
import { indexBody } from "@/test-fixtures/university-index";

const mockParams: { current: Record<string, string> } = { current: {} };
const mockEntry: { current: { entry: boolean; from: string | undefined } } = { current: { entry: true, from: undefined } };
jest.mock("@/shell/useSectionEntry", () => ({ useSectionEntry: () => mockEntry.current }));
jest.mock("expo-router", () => ({
  useLocalSearchParams: () => mockParams.current,
  useNavigation: () => ({ getState: () => ({ routes: [{ name: "index" }] }) }),
  router: { push: jest.fn(), back: jest.fn(), canGoBack: () => false, setParams: jest.fn(), navigate: jest.fn(), replace: jest.fn(), dismissTo: jest.fn() },
}));
jest.mock("@/features/universities/CatalogMap", () => ({ CatalogMap: () => null }));
jest.mock("@/config", () => ({ getConfig: () => ({ supabaseUrl: "http://localhost:46421", supabasePublishableKey: "k", portalBaseUrl: "http://localhost:46430" }) }));
jest.mock("expo-file-system", () => jest.requireActual("@/test-fixtures/memory-file-system").memoryFileSystem());

const catalogue = () => testApi(fakeTransport({ student_university_index_v1: indexBody(), student_university_favorites_v1: [] }).transport);

beforeEach(() => {
  jest.requireMock("expo-file-system").__files.clear();
  mockParams.current = {};
  mockEntry.current = { entry: true, from: undefined };
  (router.push as jest.Mock).mockClear();
  (router.navigate as jest.Mock).mockClear();
});

describe("корень «Университетов»", () => {
  it("«‹ Ещё», крупный заголовок, строка «Избранное» и заголовок «Страны»; вводной строки под заголовком нет", async () => {
    mockParams.current = { all: "1" };
    await renderPortal(<UniversitiesScreen />, catalogue());
    expect(await screen.findByTestId("country-MY")).toBeTruthy();
    expect(screen.getByTestId("universities-back")).toHaveAccessibleName("Назад: Ещё");
    expect(screen.getByTestId("title-universities").props.accessibilityRole).toBe("header");
    expect(screen.getByRole("header", { name: "Страны" })).toBeTruthy();
    expect(screen.queryByText("Шесть стран: города, университеты, программы и стоимость обучения.")).toBeNull();
    // «Избранное» - строка-переход нового вида с прежним адресом: «Главная», список «Вузы».
    const favorites = screen.getByTestId("catalog-favorites-link");
    expect(favorites).toHaveAccessibleName("Избранное");
    // цель нажатия не меньше 44 pt (так проверялась прежняя отдельная ссылка «Избранное», её заменила эта строка)
    expect(StyleSheet.flatten(favorites.props.style).minHeight).toBeGreaterThanOrEqual(44);
    await fireEvent.press(favorites);
    expect(router.navigate).toHaveBeenCalledWith(expect.stringMatching(/^\/home\?list=universities&at=\d+$/));
  });

  it("на кыргызском строка «Избранное» называется словом из общего словаря", async () => {
    mockParams.current = { all: "1" };
    await renderPortal(<UniversitiesScreen />, catalogue(), "ky");
    await screen.findByTestId("country-MY");
    expect(screen.getByTestId("catalog-favorites-link")).toHaveAccessibleName("Тандалмалар");
  });

  it("глубже входа (открыт из «Все страны»): строки «‹ Ещё» нет, заголовок и «Избранное» на месте", async () => {
    mockEntry.current = { entry: false, from: undefined };
    mockParams.current = { all: "1" };
    await renderPortal(<UniversitiesScreen />, catalogue());
    await screen.findByTestId("country-MY");
    expect(screen.queryByTestId("universities-back")).toBeNull();
    expect(screen.getByTestId("title-universities")).toBeTruthy();
    expect(screen.getByTestId("catalog-favorites-link")).toBeTruthy();
  });
});

describe("страна", () => {
  it("шапка: название заголовком, «Все страны» рядом, число вузов и городов под ним; «Другие вузы страны» - заголовок", async () => {
    mockParams.current = { code: "my" };
    await renderPortal(<CountryScreen />, catalogue());
    await screen.findByTestId("city-penang");
    expect(screen.getByRole("header", { name: "Малайзия" })).toBeTruthy();
    expect(screen.getByTestId("all-countries")).toHaveAccessibleName("Все страны");
    expect(screen.getByTestId("place-counts").props.children).toMatch(/^5\sуниверситетов · 3\sгорода$/);
    expect(screen.getByRole("header", { name: "Другие вузы страны" })).toBeTruthy();
  });

  it("«Списком»: заголовок группы без страницы города - заголовок, читалка слышит название и число вузов", async () => {
    mockParams.current = { code: "my", view: "list" };
    await renderPortal(<CountryScreen />, catalogue());
    await screen.findByText("Академия Альфа");
    const heading = screen.getByTestId("group-heading");
    expect(heading.props.accessibilityRole).toBe("header");
    expect(heading.props.accessibilityLabel).toMatch(/^Город не указан, 1\sуниверситет$/);
  });

  it("пустая страна: белая карточка с заголовком и кнопкой «Все страны», без пояснения «появятся после проверки»", async () => {
    mockParams.current = { code: "ae" };
    await renderPortal(<CountryScreen />, catalogue());
    const empty = await screen.findByTestId("country-empty");
    expect(within(empty).getByText("В этой стране пока нет опубликованных университетов")).toBeTruthy();
    expect(screen.queryByText("Университеты появятся здесь после проверки и публикации.")).toBeNull();
    // Ссылки у названия нет: путь к списку стран - кнопка в карточке.
    expect(screen.queryByTestId("all-countries")).toBeNull();
    await fireEvent.press(within(empty).getByText("Все страны"));
    expect(router.push).toHaveBeenLastCalledWith("/universities?all=1");
  });
});

describe("страна: число в сером кружке заголовков", () => {
  /** Число в кружке рядом с заголовком: подпись этого заголовка, а кружок для читалки скрыт, поэтому ищем и скрытое. */
  const badgeOf = (heading: ReturnType<typeof screen.getByTestId>, value: string) => within(heading).getByText(value, { includeHiddenElements: true });

  it("«Списком»: в кружке заголовка группы число вузов этой группы (Куала-Лумпур - 2, остальные - по 1)", async () => {
    mockParams.current = { code: "my", view: "list" };
    await renderPortal(<CountryScreen />, catalogue());
    await screen.findByText("Академия Альфа");
    const groups = [...screen.getAllByTestId("group-open"), screen.getByTestId("group-heading")];
    const label = (title: string) => groups.find((group) => String(group.props.accessibilityLabel).startsWith(`${title}, `))!;
    expect(badgeOf(label("Куала-Лумпур"), "2")).toBeTruthy();
    expect(label("Куала-Лумпур").props.accessibilityLabel).toMatch(/^Куала-Лумпур, 2\sуниверситета$/);
    for (const title of ["Пенанг", "Субанг-Джая", "Город не указан"]) expect(badgeOf(label(title), "1")).toBeTruthy();
  });

  it("поиск «kuala»: «Города» несёт число найденных городов (1), «Университеты» - вузов (2); без поиска «Другие вузы страны» - число вузов без города (1)", async () => {
    mockParams.current = { code: "my" };
    await renderPortal(<CountryScreen />, catalogue());
    const heading = async (name: string) => (await screen.findByRole("header", { name })).parent!;
    expect(within(await heading("Другие вузы страны")).getByText("1")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("country-search"), "kuala");
    await screen.findByTestId("city-kuala-lumpur");
    expect(within(await heading("Города")).getByText("1")).toBeTruthy();
    expect(within(await heading("Университеты")).getByText("2")).toBeTruthy();
  });
});

describe("город", () => {
  it("«Интересный факт» белой карточкой со ссылкой «Источник» (цель 44), без абзаца-описания", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    mockParams.current = { code: "my", city: "penang" };
    await renderPortal(<CityScreen />, catalogue());
    const fact = await screen.findByTestId("city-fact");
    expect(within(fact).getByText("Интересный факт")).toBeTruthy();
    expect(within(fact).getByText("Факт Пенанг")).toBeTruthy();
    expect(screen.queryByText("Город Пенанг")).toBeNull();
    const source = screen.getByTestId("city-fact-source");
    expect(source.props.accessibilityRole).toBe("link");
    expect(StyleSheet.flatten(source.props.style).minHeight).toBeGreaterThanOrEqual(44);
    await fireEvent.press(source);
    expect(open).toHaveBeenCalledWith("https://commons.wikimedia.org/wiki/Fact");
    expect(screen.getByRole("header", { name: "Университеты" })).toBeTruthy();
    open.mockRestore();
  });
});

describe("страница вуза", () => {
  const detail = () => ({
    ...detailBody(twelvePrograms()),
    costs: {
      rows: [
        { id: uuidN(50), kind: "tuition", period: "year", studyLevel: "bachelor", programId: null, teachingLanguage: "en", currency: "MYR", exponent: 2, amountMinMinor: 3500000, amountMaxMinor: null, usdApproxMin: 7500, usdApproxMax: null, academicYear: "2026/27", note: null, source: { kind: "agency", url: null }, verifiedOn: "2026-10-16" },
      ],
      fxRates: [{ currency: "MYR", unitsPerUsd: 4.67, asOf: "2026-10-16", sourceName: "Central Bank of Malaysia" }],
    },
  });

  it("«Стоимость» и «Программы вуза» - заголовки над белыми карточками; оговорки о сумме на месте", async () => {
    mockParams.current = { id: uuidN(1) };
    await renderPortal(<UniversityScreen />, testApi(fakeTransport({ student_university_detail_v1: detail(), student_university_favorites_v1: [] }).transport));
    expect(await screen.findByRole("header", { name: "Стоимость" })).toBeTruthy();
    const costs = screen.getByTestId("university-costs");
    expect(within(costs).getByText("Окончательную сумму указывает университет.")).toBeTruthy();
    expect(screen.getByRole("header", { name: "Программы вуза" })).toBeTruthy();
    expect(screen.getByTestId("university-about")).toBeTruthy();
  });

  it("поле подбора: варианты строками, у выбранного нет красной заливки и рамки (выбор - словом и галочкой)", async () => {
    mockParams.current = { id: uuidN(1) };
    await renderPortal(<UniversityScreen />, testApi(fakeTransport({ student_university_detail_v1: detail(), student_university_favorites_v1: [] }).transport));
    await screen.findByTestId("program-filter");
    await fireEvent.press(screen.getByTestId("facet-level"));
    const any = screen.getByTestId("facet-level-any");
    expect(any.props.accessibilityState).toEqual({ checked: true, disabled: false });
    const style = StyleSheet.flatten(any.props.style);
    expect(style.backgroundColor).toBeUndefined();
    expect(style.borderWidth).toBeUndefined();
    expect(style.minHeight).toBeGreaterThanOrEqual(44);
  });
});
