// Новый вид «Университетов» («Живой EVO», 30.11.2026) и простейший UX (замечание владельца 01.12.2026): корень раздела как у других
// разделов («‹ Учёба» - вузы в «Учёбе» с 02.12.2026, крупный заголовок) со строкой «Избранное» и без вводной строки; шапка страны с «Все страны» у названия; заголовки
// групп с числом; пустая страна и факт города - белыми карточками без пояснений; варианты подбора без красной заливки выбранного.
import { fireEvent, screen, within } from "@testing-library/react-native";
import { router } from "expo-router";
import { Linking, StyleSheet } from "react-native";

import { UNIVERSITY_PHOTOS } from "@web/lib/platform-university-catalog";
import { getPortalStrings } from "@web/lib/portal/i18n";

import { UniversityTileView } from "@/features/universities/cards";
import { CityScreen } from "@/features/universities/CityScreen";
import { CountryScreen } from "@/features/universities/CountryScreen";
import { UniversitiesScreen } from "@/features/universities/UniversitiesScreen";
import { UniversityScreen } from "@/features/universities/UniversityScreen";
import type { TileModel } from "@/features/universities/model";
import manifest from "@/features/universities/photo-manifest.generated.json";
import { detailBody, twelvePrograms } from "@/test-fixtures/programs";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { fakeTransport, uuidN } from "@/test-fixtures/universities";
import { indexBody } from "@/test-fixtures/university-index";
import { lightTokens } from "@/theme/tokens.generated";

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
  it("«‹ Учёба», крупный заголовок, строка «Избранное» и заголовок «Страны»; вводной строки под заголовком нет", async () => {
    mockParams.current = { all: "1" };
    await renderPortal(<UniversitiesScreen />, catalogue());
    expect(await screen.findByTestId("country-MY")).toBeTruthy();
    expect(screen.getByTestId("universities-back")).toHaveAccessibleName("Назад: Учёба");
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

  it("глубже входа (открыт из «Все страны»): строки «‹ Учёба» нет, заголовок и «Избранное» на месте", async () => {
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

describe("карточка вуза без фото (P3-3, дизайн-проверка #1634)", () => {
  const strings = getPortalStrings("universities", "ru");
  const tile = (over: Partial<TileModel> = {}): TileModel => ({ id: "u1", name: "Университет Зета", place: "Куала-Лумпур", levels: ["Бакалавриат"], photoKey: null, ...over });
  const show = (model: TileModel, favored: boolean | null = false) => renderPortal(<UniversityTileView tile={model} strings={strings} favored={favored} onToggle={jest.fn()} photoActive />, catalogue());

  type Json = { type: string; props: { style?: unknown }; children: (Json | string)[] | null };
  /** Узлы дерева теста по условию (дерево тестового рендера, без скрытых от читалки). */
  const hosts = (match: (node: Json) => boolean): Json[] => {
    const found: Json[] = [];
    const walk = (node: Json | string | null | Json[]): void => {
      if (node === null || typeof node === "string") return;
      if (Array.isArray(node)) return node.forEach(walk);
      if (match(node)) found.push(node);
      node.children?.forEach(walk);
    };
    walk(screen.toJSON() as Json | Json[] | null);
    return found;
  };
  const flat = (style: unknown) => StyleSheet.flatten(style as never) as Record<string, unknown> | undefined;
  const styleOf = (node: Json) => flat(node.props.style);
  /** Значки (svg): у карточки без сердечка единственный мог быть значок перечёркнутой картинки на плашке. */
  const icons = () => hosts((node) => node.type === "RNSVGSvgView");
  /** Блок фото карточки вуза: высота 150 pt (`TILE_PHOTO`). */
  const photoBlocks = () => hosts((node) => styleOf(node)?.height === 150);

  it("ключа фото нет: блока фото нет вовсе (ни плашки, ни значка перечёркнутой картинки, ни блока 150 pt), карточка начинается с названия, подпись читалки та же", async () => {
    await show(tile(), null); // без сердечка: любой значок в дереве был бы значком заглушки
    expect(screen.queryByTestId("uni-photo-u1", { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByTestId("uni-photo-u1-placeholder", { includeHiddenElements: true })).toBeNull();
    expect(icons()).toHaveLength(0);
    expect(photoBlocks()).toHaveLength(0);
    expect(screen.getByTestId("tile-u1")).toHaveAccessibleName(/^Университет Зета\. Куала-Лумпур\. .*Бакалавриат/);
    expect(screen.getByText("Университет Зета")).toBeTruthy();
  });

  it("фото есть в библиотеке, но не перенесено в бакет (в приложении его не показывают): то же, что без ключа", async () => {
    // Ключ берётся из данных, а не зашит: тест не ломается, когда очередное фото переносят в бакет.
    const keyWithoutCopy = Object.keys(UNIVERSITY_PHOTOS).find((key) => !Object.hasOwn(manifest.entries, key));
    if (keyWithoutCopy === undefined) throw new Error("в библиотеке нет фото без копии в бакете: этому тесту нужен такой ключ");
    await show(tile({ photoKey: keyWithoutCopy }), null);
    expect(screen.queryByTestId("uni-photo-u1", { includeHiddenElements: true })).toBeNull();
    expect(icons()).toHaveLength(0);
    expect(photoBlocks()).toHaveLength(0);
  });

  it("сердечко без фото: значок без белого круга у края названия, цель 44 pt, название не заходит под него; нажатие работает", async () => {
    const onToggle = jest.fn();
    await renderPortal(<UniversityTileView tile={tile()} strings={strings} favored={false} onToggle={onToggle} photoActive />, catalogue());
    const heart = screen.getByTestId("heart-Университет Зета");
    expect(flat(heart.props.style)).toMatchObject({ width: 44, height: 44 });
    expect(flat(heart.props.style)?.backgroundColor).toBeUndefined();
    expect(icons()).toHaveLength(1); // сердечко, и больше ничего
    // справа у названия место под сердечко (цель сердечка 44 pt от края карточки 6 pt, поле текста 16 pt)
    expect(flat(screen.getByText("Университет Зета").parent!.props.style)?.paddingRight).toBe(36);
    await fireEvent.press(heart);
    expect(onToggle).toHaveBeenCalledWith("u1", true);
  });

  it("с фото всё как раньше: снимок 150 pt, сердечко в белом круге на снимке, название без запаса справа", async () => {
    await show(tile({ photoKey: "sunway" }), false);
    expect(await screen.findByTestId("uni-photo-u1", { includeHiddenElements: true })).toBeTruthy();
    expect(photoBlocks().length).toBeGreaterThanOrEqual(1);
    const heart = screen.getByTestId("heart-Университет Зета");
    expect(flat(heart.props.style)?.backgroundColor).toBe(lightTokens.surface);
    expect(flat(screen.getByText("Университет Зета").parent!.props.style)?.paddingRight).toBe(0);
    // у фото `sunway` в библиотеке есть автор и лицензия (CC BY-SA), на карточке их и кнопки «©» нет
    expect(screen.queryByText("©", { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByTestId("credit-u1")).toBeNull();
  });

  it("«Списком»: карточки без фото стоят в списке на своих местах и без плашек, карточки с фото - со снимком", async () => {
    mockParams.current = { code: "my", view: "list" };
    await renderPortal(<CountryScreen />, catalogue());
    await screen.findByTestId(`tile-${uuidN(8)}`);
    const withPhoto = [1, 2].map((n) => `uni-photo-${uuidN(n)}`);
    const without = [3, 4, 8].map((n) => `uni-photo-${uuidN(n)}`);
    for (const id of withPhoto) expect(screen.getByTestId(id, { includeHiddenElements: true })).toBeTruthy();
    for (const id of without) {
      expect(screen.queryByTestId(id, { includeHiddenElements: true })).toBeNull();
      expect(screen.queryByTestId(`${id}-placeholder`, { includeHiddenElements: true })).toBeNull();
    }
    // все пять карточек Малайзии на месте и в прежнем порядке (он тот же, что был с плашками на месте фото: сверено на прежнем коде)
    expect(screen.getAllByTestId(/^tile-/).map((node) => node.props.testID)).toEqual([8, 2, 1, 3, 4].map((n) => `tile-${uuidN(n)}`));
  });
});
