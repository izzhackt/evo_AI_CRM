// «Английский» (G52, G53, G56, ревью #1567; новый вид «Живой EVO» 30.11.2026): «‹ Учёба» и крупный заголовок, карточка модуля без
// описаний с полосой, «Продолжить · Урок N» («Начать · Урок 1» у нетронутого модуля) и строками «Повторить ошибки» (по банку ошибок)
// и «Тест по английскому», плитки по две в ряд с фото, темой чипом, «Урок N» с чипом состояния, названием до трёх строк и серой
// строкой «Заданий: N» / «Верно: N из M», все модули, обложка без фото, цвета в тёмной теме. Чтения идут по настоящему пути
// приложения на поддельном транспорте; данные синтетические.
import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import { router } from "expo-router";
import { Dimensions, StyleSheet } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { PortalApiProvider } from "@/api/PortalApi";
import { EnglishScreen, firstUnfinished } from "@/features/learning/english/EnglishScreen";
import { LessonTileCover, fallbackArtWidth, lessonHeroHeight } from "@/features/learning/english/LessonCover";
import { LangProvider } from "@/i18n/LangProvider";
import { LESSON_ART_KEYS, LessonArt } from "@/features/learning/english/LessonArt";
import { LESSON_COVERS } from "@/features/learning/english/covers";
import { darkTokens, lightTokens } from "@/theme/tokens.generated";
import { ThemeProvider } from "@/theme/ThemeProvider";
import { MODULE_ID, lessonId, lessonSummary, modulesFixture, reviewItems } from "@/test-fixtures/english";
import { renderPortal, testApi, testClient } from "@/test-fixtures/render";
import { failure, fakeTransport } from "@/test-fixtures/universities";

jest.mock("expo-router", () => ({
  router: { navigate: jest.fn(), back: jest.fn() },
  useRouter: () => ({ back: jest.fn(), canGoBack: () => true, navigate: jest.fn() }),
}));

const LESSONS = [
  { n: 1, completed: true, last: { correct: 7, total: 8 } },
  { n: 2, completed: true, last: { correct: 8, total: 8 } },
  { n: 3, draft: true },
  { n: 4 },
];
/** Обложка скрыта от читалки (она декоративная), поэтому проверки вида идут с `includeHiddenElements`. */
const hidden = { includeHiddenElements: true };
const flat = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;
const CONTENT_WIDTH = 358; // экран 390 pt без полей по 16

type Json = { type: string; children?: (Json | string)[] | null } | (Json | string)[] | null;
/** Есть ли в дереве экрана хост-элемент данного типа (дерево сериализовать нельзя: в свойствах провайдеров есть циклы). */
function hasHostType(node: Json, type: string): boolean {
  if (node === null || typeof node === "string") return false;
  if (Array.isArray(node)) return node.some((child) => hasHostType(child as Json, type));
  return node.type === type || (node.children ?? []).some((child) => hasHostType(child as Json, type));
}

/** Ширину блока плиток телефон сообщает сам; в Jest раскладки нет, поэтому сообщаем её тем же событием. */
async function layoutGrids(width = CONTENT_WIDTH) {
  for (const grid of screen.getAllByTestId("english-grid")) await fireEvent(grid, "layout", { nativeEvent: { layout: { x: 0, y: 0, width, height: 0 } } });
}

async function open(handlers: Record<string, unknown>, lang: "ru" | "ky" = "ru", width = CONTENT_WIDTH) {
  const fake = fakeTransport({ learning_modules_v1: modulesFixture(LESSONS), learning_review_v1: reviewItems(1, 0), ...handlers });
  const view = await renderPortal(<EnglishScreen />, testApi(fake.transport), lang);
  await screen.findAllByTestId("english-grid");
  await layoutGrids(width);
  return { ...fake, ...view };
}

beforeEach(() => {
  jest.mocked(router.navigate).mockClear();
  Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 1 }, screen: { width: 390, height: 844, scale: 3, fontScale: 1 } });
});

describe("блок модуля (G52)", () => {
  it("название, «Пройдено уроков: 2 из 4» и цельная полоса; заметки об уровне и подсказки к тесту, которых на сайте нет, не показываются", async () => {
    await open({});
    expect(screen.getByText("Модуль один")).toBeTruthy();
    expect(screen.getByTestId("english-progress")).toHaveTextContent("Пройдено уроков: 2 из 4");
    const bar = screen.getByTestId("english-progress-bar");
    expect(bar.props.accessibilityRole).toBe("progressbar");
    expect(bar.props.accessibilityLabel).toBe("Пройдено уроков: 2 из 4");
    expect(bar.props.accessibilityValue).toEqual({ min: 0, max: 4, now: 2 });
    expect(screen.queryByText(/Заметка об уровне/)).toBeNull();
    expect(screen.queryByText(/36 заданий покажут/)).toBeNull();
    expect(screen.getByTestId("english-test-open")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("english-test-open"));
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/tests/[key]", params: { key: "english36" } });
  });

  it("все модули, а не только первый: у каждого свой блок и своя полоса", async () => {
    await open({ learning_modules_v1: modulesFixture(LESSONS, [{ title: "Второй модуль" }]) });
    expect(screen.getByText("Модуль один")).toBeTruthy();
    expect(screen.getByText("Второй модуль")).toBeTruthy();
    expect(screen.getAllByTestId("english-progress-bar")).toHaveLength(2);
  });

  it("модулей нет: «Уроки готовятся» со значком, как пустое состояние сайта", async () => {
    const fake = fakeTransport({ learning_modules_v1: { modules: [] } });
    await renderPortal(<EnglishScreen />, testApi(fake.transport));
    expect(await screen.findByText("Уроки готовятся")).toBeTruthy();
    expect(screen.getByText("Когда проверенный модуль будет опубликован, он появится здесь.")).toBeTruthy();
    // Значок lucide рисуется векторным элементом внутри блока пустого состояния (в дереве он скрыт от читалки).
    expect(hasHostType(screen.toJSON(), "RNSVGSvgView")).toBe(true);
  });

  it("«‹ Учёба» над крупным заголовком ведёт к оглавлению вкладки, а не по стеку", async () => {
    await open({});
    const back = screen.getByTestId("english-back");
    expect(back.props.accessibilityRole).toBe("button");
    expect(back.props.accessibilityLabel).toBe("Назад: Учёба");
    expect(within(back).getByText("Учёба")).toBeTruthy();
    expect(screen.getByTestId("title-english")).toHaveTextContent("Английский");
    expect(flat(screen.getByTestId("title-english"))).toMatchObject({ fontSize: 30, fontFamily: "GolosText-Bold" });
    await fireEvent.press(back);
    expect(router.navigate).toHaveBeenCalledWith("/study");
  });

  it("полоса нового вида: 8 pt, радиус 4, заливка цветом текста по доле пройденного", async () => {
    await open({});
    expect(flat(screen.getByTestId("english-progress-bar"))).toMatchObject({ height: 8, borderRadius: 4, backgroundColor: lightTokens.line });
    expect(flat(screen.getByTestId("english-progress-bar-fill"))).toMatchObject({ width: "50%", backgroundColor: lightTokens.text });
  });

  it("красная «Продолжить · Урок 3» ведёт к первому непройденному уроку (начатый третий, а не новый четвёртый)", async () => {
    await open({});
    const next = screen.getByTestId("english-continue");
    expect(next).toHaveTextContent("Продолжить · Урок 3");
    expect(flat(next)).toMatchObject({ backgroundColor: lightTokens.accent, borderRadius: 14, minHeight: 50 });
    await fireEvent.press(next);
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/english/lesson/[lessonId]", params: { lessonId: lessonId(3) } });
  });

  it("ни один урок модуля не начат: «Начать · Урок 1» (а не «Продолжить»), ведёт к первому уроку; по-кыргызски из словарей", async () => {
    await open({ learning_modules_v1: modulesFixture([{ n: 1 }, { n: 2 }, { n: 3 }]) });
    const next = screen.getByTestId("english-continue");
    expect(next).toHaveTextContent("Начать · Урок 1");
    await fireEvent.press(next);
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/english/lesson/[lessonId]", params: { lessonId: lessonId(1) } });
    await open({ learning_modules_v1: modulesFixture([{ n: 1 }, { n: 2 }]) }, "ky");
    expect(screen.getByTestId("english-continue")).toHaveTextContent("Баштоо · 1-сабак");
  });

  it("начат только черновик первого урока: это уже «Продолжить · Урок 1»", async () => {
    await open({ learning_modules_v1: modulesFixture([{ n: 1, draft: true }, { n: 2 }]) });
    expect(screen.getByTestId("english-continue")).toHaveTextContent("Продолжить · Урок 1");
  });

  it("все уроки модуля пройдены: красной кнопки нет, строки повторения и теста остаются", async () => {
    await open({ learning_modules_v1: modulesFixture([{ n: 1, completed: true }, { n: 2, completed: true }]), learning_review_v1: reviewItems(1, 2) });
    await screen.findByTestId("english-review-open");
    expect(screen.queryByTestId("english-continue")).toBeNull();
    expect(screen.getByTestId("english-test-open")).toBeTruthy();
  });

  it("первый непройденный - по порядку уроков, даже если список пришёл вперемешку; всё пройдено - никакого", () => {
    const lessons = [lessonSummary({ n: 3 }), lessonSummary({ n: 1, completed: true }), lessonSummary({ n: 2 })];
    expect(firstUnfinished(lessons)?.orderIndex).toBe(2);
    expect(firstUnfinished([lessonSummary({ n: 1, completed: true })])).toBeNull();
    expect(firstUnfinished([])).toBeNull();
  });

  it("строки «Повторить ошибки» и «Тест по английскому»: кнопки на всю строку не ниже 44 pt, с названием для читалки", async () => {
    await open({ learning_review_v1: reviewItems(1, 2) });
    const review = await screen.findByTestId("english-review-open");
    const test = screen.getByTestId("english-test-open");
    expect(review.props.accessibilityLabel).toBe("Повторить ошибки");
    expect(test.props.accessibilityLabel).toBe("Тест по английскому");
    for (const row of [review, test]) {
      expect(row.props.accessibilityRole).toBe("button");
      expect(flat(row).minHeight).toBeGreaterThanOrEqual(44);
    }
  });
});

describe("плитки уроков (G52)", () => {
  it("по две в ряд: ширина берётся у самого блока (поля экрана не зашиты числом), две плитки и просвет 12 дают ширину блока", async () => {
    await open({});
    const widths = [1, 2, 3, 4].map((n) => flat(screen.getByTestId(`english-tile-en-m1-l0${n}`)).width);
    expect(new Set(widths).size).toBe(1);
    expect(widths[0]).toBe(173);
    expect((widths[0] as number) * 2 + 12).toBe(CONTENT_WIDTH);
    const grid = flat(screen.getByTestId("english-grid"));
    expect(grid).toMatchObject({ flexDirection: "row", flexWrap: "wrap", gap: 12 });
  });

  it("другая ширина блока (другие поля, окно): плитки пересчитываются", async () => {
    await open({}, "ru", 300);
    expect(flat(screen.getByTestId("english-tile-en-m1-l01")).width).toBe(144);
    await layoutGrids(400);
    expect(flat(screen.getByTestId("english-tile-en-m1-l01")).width).toBe(194);
  });

  it("до первого замера плиток нет (ширина неизвестна), после замера они есть", async () => {
    const fake = fakeTransport({ learning_modules_v1: modulesFixture(LESSONS), learning_review_v1: reviewItems(1, 0) });
    await renderPortal(<EnglishScreen />, testApi(fake.transport));
    await screen.findAllByTestId("english-grid");
    expect(screen.queryByTestId("english-tile-en-m1-l01")).toBeNull();
    await layoutGrids();
    expect(screen.getByTestId("english-tile-en-m1-l01")).toBeTruthy();
  });

  it("фон и тень на одном растянутом по ряду блоке без рамки (радиус 18), нажимаемая область заполняет его (у плитки ниже соседа не остаётся полосы фона)", async () => {
    await open({});
    for (const key of ["en-m1-l01", "en-m1-l04"]) {
      const tile = flat(screen.getByTestId(`english-tile-${key}`));
      expect(tile).toMatchObject({ borderRadius: 18, backgroundColor: lightTokens.surface });
      expect(tile.boxShadow).toBe(lightTokens.shadowCard);
      expect(tile.borderWidth).toBeUndefined();
      // Блок не задаёт высоту сам: ряд растягивает его по самой высокой плитке (alignItems по умолчанию stretch).
      expect(tile.height).toBeUndefined();
      expect(tile.alignSelf).toBeUndefined();
      const press = flat(screen.getByTestId(`english-lesson-${key}`));
      expect(press.flexGrow).toBe(1);
      expect(press.overflow).toBe("hidden");
      // У внутреннего блока ни рамки, ни фона, ни тени: он только заполняет внешний и режет углы фото.
      for (const own of ["borderWidth", "backgroundColor", "boxShadow"]) expect(press[own]).toBeUndefined();
    }
  });

  it("плитка: фото с английской темой, «Урок N», название; чип состояния только у пройденного и начатого; под названием серая строка: у пройденного «Верно: N из M», у остальных «Заданий: N»", async () => {
    await open({});
    const first = within(screen.getByTestId("english-lesson-en-m1-l01"));
    expect(first.getByTestId("lesson-cover-photo", hidden)).toBeTruthy();
    expect(first.getByText(LESSON_COVERS["en-m1-l01"].label, hidden)).toBeTruthy();
    expect(first.getByText("Урок 1")).toBeTruthy();
    expect(first.getByText("Урок номер 1")).toBeTruthy();
    expect(within(screen.getByTestId("english-state-en-m1-l01")).getByText("Пройден")).toBeTruthy();
    expect(screen.getByTestId("english-detail-en-m1-l01")).toHaveTextContent("Верно: 7 из 8");
    expect(first.queryByText("Заданий: 8")).toBeNull();
    // На фото номера нет: он стоит словом под фото.
    expect(first.queryByText("01", hidden)).toBeNull();
    expect(within(screen.getByTestId("english-state-en-m1-l03")).getByText("В процессе")).toBeTruthy();
    expect(screen.getByTestId("english-detail-en-m1-l03")).toHaveTextContent("Заданий: 8");
    // У нового урока подписи состояния нет вовсе, как на сайте; число заданий есть.
    expect(screen.queryByTestId("english-state-en-m1-l04")).toBeNull();
    expect(screen.queryByText("Не начат")).toBeNull();
    expect(screen.getByTestId("english-detail-en-m1-l04")).toHaveTextContent("Заданий: 8");
    expect(within(screen.getByTestId("english-lesson-en-m1-l04")).queryByText(/Верно/)).toBeNull();
  });


  it("фото плитки вписано в рамку явными 100% по ширине и высоте (ревью #1633, S6): с одним `absoluteFill` изображение React Native рисовалось натуральным размером от левого верха", async () => {
    await open({});
    const photo = within(screen.getByTestId("english-lesson-en-m1-l01")).getByTestId("lesson-cover-photo", hidden);
    expect(flat(photo)).toMatchObject({ position: "absolute", top: 0, left: 0, width: "100%", height: "100%" });
    expect(photo.props.resizeMode).toBe("cover");
  });
  it("название до трёх строк 14,5 pt (в две длинное резалось «…»), «Урок N» и серая строка 12,5 pt вторым цветом", async () => {
    await open({});
    const first = within(screen.getByTestId("english-lesson-en-m1-l01"));
    const title = first.getByText("Урок номер 1");
    expect(title.props.numberOfLines).toBe(3);
    expect(flat(title)).toMatchObject({ fontSize: 14.5, fontFamily: "GolosText-SemiBold", color: lightTokens.text });
    expect(flat(first.getByText("Урок 1"))).toMatchObject({ fontSize: 12.5, fontFamily: "GolosText-SemiBold", color: lightTokens.text2 });
    expect(flat(screen.getByTestId("english-detail-en-m1-l01"))).toMatchObject({ fontSize: 12.5, color: lightTokens.text2 });
  });

  it("чип «Пройден» зелёный: сплошной зелёный текст на зелёном оттенке (прозрачность только у заливки); «В процессе» нейтральный", async () => {
    await open({});
    const done = screen.getByTestId("english-state-en-m1-l01");
    expect(flat(done)).toMatchObject({ borderRadius: lightTokens.radiusChip, overflow: "hidden" });
    expect(flat(screen.getByTestId("english-state-en-m1-l01-tint"))).toMatchObject({ backgroundColor: lightTokens.ok, opacity: 0.12 });
    const doneText = within(done).getByText("Пройден");
    expect(flat(doneText).color).toBe(lightTokens.ok);
    expect(flat(doneText).opacity).toBeUndefined();
    const draft = screen.getByTestId("english-state-en-m1-l03");
    expect(flat(draft).backgroundColor).toBe(lightTokens.bg);
    expect(screen.queryByTestId("english-state-en-m1-l03-tint")).toBeNull();
    expect(flat(within(draft).getByText("В процессе")).color).toBe(lightTokens.text2);
  });

  it("у урока без фото прежняя обложка: номер у пройденного зелёный, у остальных вторым цветом", async () => {
    await open({ learning_modules_v1: modulesFixture([{ n: 8, key: "en-m9-l98", completed: true }, { n: 9, key: "en-m9-l99" }]) });
    const colour = (key: string) => flat(within(screen.getByTestId(`lesson-cover-${key}`, hidden)).getByTestId("lesson-number-text", hidden)).color;
    expect(colour("en-m9-l98")).toBe(lightTokens.ok);
    expect(colour("en-m9-l99")).toBe(lightTokens.text2);
  });

  it("читалка слышит одно имя плитки: номер, название, число заданий и состояние", async () => {
    await open({});
    expect(screen.getByTestId("english-lesson-en-m1-l01").props.accessibilityLabel).toBe("Урок 1. Урок номер 1. Заданий: 8. Пройден · Верно: 7 из 8");
    expect(screen.getByTestId("english-lesson-en-m1-l04").props.accessibilityLabel).toBe("Урок 4. Урок номер 4. Заданий: 8");
    // Обложка декоративная: читалка её не обходит.
    expect(screen.getByTestId("lesson-cover-en-m1-l01", hidden).props.accessibilityElementsHidden).toBe(true);
  });

  it("нажатие открывает урок", async () => {
    await open({});
    await fireEvent.press(screen.getByTestId("english-lesson-en-m1-l02"));
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/english/lesson/[lessonId]", params: { lessonId: "bbbbbbbb-0000-4000-8000-000000000002" } });
  });

  it("кыргызский: названия уроков, «Урок N», подписи состояний и кнопка из словаря", async () => {
    await open({}, "ky");
    const first = within(screen.getByTestId("english-lesson-en-m1-l01"));
    expect(first.getByText("1-сабак (ky)")).toBeTruthy();
    expect(first.getByText("1-сабак")).toBeTruthy();
    expect(first.getByText("Өтүлдү")).toBeTruthy();
    expect(screen.getByTestId("english-lesson-en-m1-l01").props.accessibilityLabel).toContain("Өтүлдү · Туура: 8 ичинен 7");
    expect(screen.getByTestId("english-continue")).toHaveTextContent("Улантуу · 3-сабак");
    expect(screen.getByTestId("english-back").props.accessibilityLabel).toBe("Артка: Окуу");
  });
});

describe("«Повторить ошибки» по банку ошибок (G53)", () => {
  it("банк не пуст: кнопка есть, даже если последняя попытка каждого урока без ошибок (раньше она пряталась)", async () => {
    await open({ learning_modules_v1: modulesFixture([{ n: 1, completed: true, last: { correct: 8, total: 8 } }]), learning_review_v1: reviewItems(1, 2) });
    expect(await screen.findByTestId("english-review-open")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("english-review-open"));
    expect(router.navigate).toHaveBeenCalledWith({ pathname: "/english/review", params: { module: MODULE_ID } });
  });

  it("банк пуст: кнопки нет, даже если в последней попытке были ошибки", async () => {
    await open({ learning_modules_v1: modulesFixture([{ n: 1, completed: true, last: { correct: 3, total: 8 } }]), learning_review_v1: reviewItems(1, 0) });
    await screen.findByTestId("english-test-open");
    expect(screen.queryByTestId("english-review-open")).toBeNull();
  });

  it("чтение банка не удалось: карта уроков остаётся, кнопки повторения нет", async () => {
    await open({ learning_review_v1: failure("42883", 404) });
    expect(screen.getByTestId("english-lesson-en-m1-l01")).toBeTruthy();
    expect(screen.queryByTestId("english-review-open")).toBeNull();
  });

  it("потянуть вниз обновляет и список, и банки ошибок (раньше только список, и кнопка «Повторить ошибки» отставала)", async () => {
    const { calls } = await open({});
    const count = (name: string) => calls.filter((c) => c.name === name).length;
    const before = { modules: count("learning_modules_v1"), review: count("learning_review_v1") };
    await act(async () => {
      screen.getByTestId("screen-scroll").props.refreshControl.props.onRefresh();
    });
    await screen.findByTestId("english-grid");
    expect(count("learning_modules_v1")).toBeGreaterThan(before.modules);
    expect(count("learning_review_v1")).toBeGreaterThan(before.review);
  });
});

describe("обложка (G52, G56)", () => {
  it("у урока без фото вместо картинки номер и линейный рисунок, а не пустое место", async () => {
    await open({ learning_modules_v1: modulesFixture([{ n: 1 }, { n: 9, key: "en-m9-l99" }]) });
    const withPhoto = screen.getByTestId("lesson-cover-en-m1-l01", hidden);
    const without = screen.getByTestId("lesson-cover-en-m9-l99", hidden);
    expect(within(withPhoto).queryByTestId("lesson-cover-photo", hidden)).toBeTruthy();
    expect(within(without).queryByTestId("lesson-cover-photo", hidden)).toBeNull();
    expect(within(without).getByText("09", hidden)).toBeTruthy();
    expect(within(without).getByTestId("lesson-art", hidden)).toBeTruthy();
  });

  it("номер урока без фото не растёт с динамическим шрифтом: на сайте он фиксированные 44 px, а рисунок рядом посчитан под обычный размер (ревью #1567, мелочь 1)", async () => {
    await open({ learning_modules_v1: modulesFixture([{ n: 9, key: "en-m9-l99" }]) });
    const numeral = within(screen.getByTestId("lesson-cover-en-m9-l99", hidden)).getByText("09", hidden);
    expect(numeral.props.allowFontScaling).toBe(false);
    expect(numeral.props.maxFontSizeMultiplier).toBe(1);
    expect(flat(numeral).fontSize).toBe(44);
  });

  it("тема на фото: белый чип слева снизу, полужирная и как написана (без заглавных), одной строкой", async () => {
    await open({});
    const chip = within(screen.getByTestId("lesson-cover-en-m1-l01", hidden)).getByTestId("lesson-topic", hidden);
    expect(flat(chip)).toMatchObject({ position: "absolute", left: 8, bottom: 8, backgroundColor: lightTokens.surface, borderRadius: lightTokens.radiusChip });
    const label = within(chip).getByText(LESSON_COVERS["en-m1-l01"].label, hidden);
    expect(flat(label)).toMatchObject({ fontFamily: "GolosText-SemiBold", color: lightTokens.text });
    expect(flat(label).textTransform).toBeUndefined();
    expect(label.props.numberOfLines).toBe(1);
    expect(label.props.accessibilityLanguage).toBe("en");
  });

  it("тёмная тема экрана: чип темы и плитка в цветах темы, без тени (поверхность и так светлее фона)", async () => {
    const fake = fakeTransport({ learning_modules_v1: modulesFixture(LESSONS), learning_review_v1: reviewItems(1, 0) });
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider initial="dark">
          <LangProvider initial="ru">
            <PortalApiProvider api={testApi(fake.transport)} client={testClient()}>
              <EnglishScreen />
            </PortalApiProvider>
          </LangProvider>
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    await screen.findAllByTestId("english-grid");
    await layoutGrids();
    const chip = within(screen.getByTestId("lesson-cover-en-m1-l01", hidden)).getByTestId("lesson-topic", hidden);
    expect(flat(chip).backgroundColor).toBe(darkTokens.surface);
    expect(flat(within(chip).getByText(LESSON_COVERS["en-m1-l01"].label, hidden)).color).toBe(darkTokens.text);
    const tile = flat(screen.getByTestId("english-tile-en-m1-l01"));
    expect(tile.backgroundColor).toBe(darkTokens.surface);
    expect(tile.boxShadow).toBeUndefined();
    expect(flat(screen.getByTestId("english-continue")).backgroundColor).toBe(darkTokens.accent);
  });

  it("рисунок без фото не шире места рядом с цифрой и просветом на экранах 320, 375 и 430 pt (раньше на 35, 24 и 14 pt вылезал за обложку)", () => {
    const tileOf = (screenWidth: number) => Math.floor((screenWidth - 2 * 16 - 12) / 2);
    for (const screenWidth of [320, 375, 390, 430]) {
      const tile = tileOf(screenWidth);
      const art = fallbackArtWidth(tile);
      // Поля обложки 12 + 12, просвет 12, самая широкая цифра номера 56.
      expect(24 + 56 + 12 + art).toBeLessThanOrEqual(tile);
      expect(art).toBeGreaterThanOrEqual(40);
      expect(art).toBeLessThanOrEqual(150);
    }
    expect([320, 375, 430].map((w) => fallbackArtWidth(tileOf(w)))).toEqual([46, 73, 101]);
    expect(fallbackArtWidth(1000)).toBe(150);
    expect(fallbackArtWidth(40)).toBe(0);
  });

  it("высота фото над заголовком урока: 132 pt на телефоне, 180 с ширины больше 520 (как веб)", () => {
    expect(lessonHeroHeight(390)).toBe(132);
    expect(lessonHeroHeight(520)).toBe(132);
    expect(lessonHeroHeight(521)).toBe(180);
  });

  it("у каждого из 12 уроков первого модуля есть свой рисунок (на случай, если фото уберут), совпадающий с картой обложек", () => {
    expect([...LESSON_ART_KEYS].sort()).toEqual(Object.keys(LESSON_COVERS).sort());
  });

  it("каждый рисунок и запасной (раскрытая книга для незнакомого урока) отрисовываются, в светлой и в тёмной теме", async () => {
    for (const scheme of ["light", "dark"] as const) {
      for (const key of [...LESSON_ART_KEYS, "en-m9-l99"]) {
        const view = await render(
          <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider initial={scheme}>
              <LessonArt lessonKey={key} done={key === "en-m1-l03"} width={120} />
            </ThemeProvider>
          </SafeAreaProvider>,
        );
        expect(screen.getByTestId("lesson-art", hidden)).toBeTruthy();
        await view.unmount();
      }
    }
  });

  it("тёмная тема: плашка и номер берут цвета темы (светлый текст на тёмной поверхности), а не светлый текст на полупрозрачном чёрном", async () => {
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider initial="dark">
          <LessonTileCover lessonKey="en-m1-l01" orderIndex={1} done={false} width={173} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    const label = screen.getByText(LESSON_COVERS["en-m1-l01"].label, hidden);
    expect(flat(label).color).toBe(darkTokens.text);
    expect(flat(label).color).not.toBe(darkTokens.onAccent);
    expect(flat(screen.getByText("01", hidden)).color).toBe(darkTokens.text);
    expect(flat(screen.getByTestId("lesson-plaque", hidden)).backgroundColor).toBe(darkTokens.surface);
    expect(flat(screen.getByTestId("lesson-number", hidden)).backgroundColor).toBe(darkTokens.surface);
  });
});

describe("плитка урока: фото только в рамке 4:3, подписи на поверхности", () => {
  it("рамка обложки режет фото (overflow hidden, высота 3/4 ширины), подписи на сплошном фоне плитки", async () => {
    await open({});
    const cover = screen.getByTestId("lesson-cover-en-m1-l01", hidden);
    const style = StyleSheet.flatten(cover.props.style) as { overflow?: string; height?: number };
    expect(style.overflow).toBe("hidden");
    const tileWidth = (StyleSheet.flatten(screen.getByTestId("english-tile-en-m1-l01").props.style) as { width: number }).width;
    expect(style.height).toBe(Math.round((tileWidth * 3) / 4));
    const text = StyleSheet.flatten(screen.getByTestId("english-tile-text-en-m1-l01").props.style) as { backgroundColor?: string };
    expect(text.backgroundColor).toBe(lightTokens.surface);
  });
});
