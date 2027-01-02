// Карточки «Главной» после веба #1489: «Ближайшие даты» (плитка, «через N дней», «Дальше», CSCA, сроки программ),
// «Что сделать сейчас» (число дел, срок словом, строки, «Ещё действий»), «Мои вузы» лентой со сроком подачи.
import { fireEvent, screen, within } from "@testing-library/react-native";
import { router } from "expo-router";

import { formatPortalMoney } from "@/domain/presentation";
import { lightTokens } from "@/theme/tokens.generated";
import { HomeScreen } from "@/features/home/HomeScreen";
import { stripCardWidth } from "@/features/home/HomeList";
import { OVERVIEW_ROW_EMPTY, PAYMENT_ROW, SLOT_ID } from "@/test-fixtures/rpc-rows";
import { favorites, homeHandlers, moveNow, restoreNow, setNow } from "@/test-fixtures/home";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { fakeTransport, preparationRow, uuidN } from "@/test-fixtures/universities";

jest.mock("@/config", () => ({ getConfig: () => ({ supabaseUrl: "http://localhost:46421", supabasePublishableKey: "k", portalBaseUrl: "http://localhost:46430" }) }));
jest.mock("expo-router", () => ({
  router: { navigate: jest.fn() },
  useLocalSearchParams: jest.fn(() => ({})),
  // Кнопка карточки CSCA открывает шаг с начала стека раздела (`useEnterSection`).
  useNavigation: () => ({ getState: () => undefined, getParent: () => undefined, dispatch: jest.fn() }),
}));
jest.mock("expo-file-system", () => jest.requireActual("@/test-fixtures/memory-file-system").memoryFileSystem());

const navigate = router.navigate as jest.Mock;
const payment = (label: string, dueAt: string) => ({ ...PAYMENT_ROW, obligation_label: label, due_at: dueAt });
const flat = (node: { props: { style?: unknown } }) => Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean)) as Record<string, unknown>;

beforeEach(() => {
  jest.requireMock("expo-file-system").__files.clear();
  navigate.mockClear();
  setNow("2026-09-08T05:00:00Z"); // 11:00 в Бишкеке
});
afterEach(restoreNow);

describe("«Ближайшие даты»", () => {
  it("строка даты: плитка «число и месяц», название и сколько осталось; ближайшие - весом", async () => {
    moveNow("2026-09-11T05:00:00Z");
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    const row = await screen.findByTestId("date-2026-09-12");
    expect(within(row).getByText("12", { includeHiddenElements: true })).toBeTruthy();
    expect(within(row).getByText("сент.", { includeHiddenElements: true })).toBeTruthy();
    expect(within(row).getByText("Нужно исправить: Паспорт")).toBeTruthy();
    // срок паспорта - завтра: слово «завтра» весом, платёж через три недели - обычным
    expect(within(row).getByTestId("date-left-2026-09-12")).toHaveTextContent("завтра");
    expect(flat(within(row).getByTestId("date-left-2026-09-12")).fontFamily).toBe("GolosText-SemiBold");
    const later = screen.getByTestId("date-2026-10-01");
    expect(within(later).getByTestId("date-left-2026-10-01")).toHaveTextContent("через 20 дней");
    expect(flat(within(later).getByTestId("date-left-2026-10-01")).fontFamily).toBe("GolosText-Regular");
    // неделя: сегодня - красный круг, день срока - точка
    expect(screen.getByTestId("week-today", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId("week-marked-2026-09-12", { includeHiddenElements: true })).toBeTruthy();
    await fireEvent.press(row);
    // строка документа открывает «Документы» на этом документе (веб: ссылка `/portal/documents#document-<slot>`)
    expect(navigate).toHaveBeenCalledWith(`/documents?focus=${SLOT_ID}`);
    // оплата - на «Оплату», без параметров
    await fireEvent.press(later);
    expect(navigate).toHaveBeenLastCalledWith("/payments");
  });

  it("в окне 60 дней дат нет, а позже есть: «Дальше» и первая такая дата с годом", async () => {
    const { transport } = fakeTransport(homeHandlers("MY", { student_portal_overview_v2: [OVERVIEW_ROW_EMPTY], student_portal_finance_v2: [payment("Взнос 9", "2027-05-01T08:00:00+00:00")] }));
    await renderPortal(<HomeScreen />, testApi(transport));
    const later = await screen.findByTestId("dates-later");
    expect(within(later).getByText("Дальше")).toBeTruthy();
    // срок платежа 1 мая 2027 - другой год, поэтому справа год
    const row = within(later).getByTestId("date-2027-05-01");
    expect(within(row).getByText("2027")).toBeTruthy();
    expect(screen.queryByText("Дат пока нет")).toBeNull();
  });

  it("дат нет совсем: одна строка со значком под неделей", async () => {
    const { transport } = fakeTransport(homeHandlers("MY", { student_portal_overview_v2: [OVERVIEW_ROW_EMPTY], student_portal_finance_v2: [], student_university_favorites_v1: [] }));
    await renderPortal(<HomeScreen />, testApi(transport));
    expect(await screen.findByText("Дат пока нет")).toBeTruthy();
    expect(screen.getByText("Здесь появятся сроки ваших действий.")).toBeTruthy();
    expect(screen.getByTestId("week-strip", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId("dates-later")).toBeNull();
  });

  it("сроки и наборы каталога в датах не участвуют: у избранного вуза и программы строки даты нет", async () => {
    moveNow("2027-03-15T05:00:00Z"); // до срока подачи набора каталога 1 мая 2027 меньше 60 дней
    const { transport } = fakeTransport(homeHandlers("MY", { student_portal_overview_v2: [OVERVIEW_ROW_EMPTY], student_portal_finance_v2: [], student_catalog_preparations_v2: [preparationRow(1)] }));
    await renderPortal(<HomeScreen />, testApi(transport));
    expect(await screen.findByText("Дат пока нет")).toBeTruthy();
    expect(screen.queryByTestId("date-2027-05-01")).toBeNull();
  });

  it("Китай: официальные даты CSCA - последний день регистрации и экзамен; строка ведёт к календарю сессий CSCA", async () => {
    moveNow("2026-10-16T05:00:00Z"); // «сегодня» главной CSCA из фикстуры
    const { transport } = fakeTransport(homeHandlers("CN", { student_portal_overview_v2: [OVERVIEW_ROW_EMPTY], student_portal_finance_v2: [] }));
    await renderPortal(<HomeScreen />, testApi(transport));
    const registration = await screen.findByTestId("date-2026-10-21");
    expect(within(registration).getByText("CSCA: регистрация закрывается")).toBeTruthy();
    expect(within(registration).getByTestId("date-left-2026-10-21")).toHaveTextContent("через 5 дней");
    const exam = screen.getByTestId("date-2026-11-14");
    expect(within(exam).getByText("CSCA: экзамен")).toBeTruthy();
    await fireEvent.press(exam);
    expect(navigate).toHaveBeenCalledWith("/csca?view=about");
  });

  it("не Китай: дат CSCA нет и главная CSCA не читается", async () => {
    moveNow("2026-10-16T05:00:00Z");
    const { transport, calls } = fakeTransport(homeHandlers("MY", { student_portal_overview_v2: [OVERVIEW_ROW_EMPTY], student_portal_finance_v2: [] }));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("slot-dates");
    expect(screen.queryByText(/CSCA/)).toBeNull();
    expect(calls.map((call) => call.name)).not.toContain("learning_track_home_v1");
  });
});

describe("«Что сделать сейчас»: дела строками", () => {
  const five = {
    student_portal_finance_v2: [
      payment("Взнос 1", "2026-09-06T08:00:00+00:00"), // два дня назад
      payment("Взнос 2", "2026-09-20T08:00:00+00:00"),
      payment("Взнос 3", "2026-10-01T08:00:00+00:00"),
      payment("Взнос 4", "2026-11-01T08:00:00+00:00"),
    ],
  };

  it("первое дело кнопкой, второе строкой со сроком, остальные раскрывает и сворачивает «Ещё N»", async () => {
    const { transport } = fakeTransport(homeHandlers("MY", five));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("case-open");
    // всего пять дел: число у заголовка, первое с суммой, красная кнопка только одна
    expect(within(screen.getByTestId("slot-case")).getByText("5")).toBeTruthy();
    // главное дело (новый вид): слово дела мелко над названием, читалка слышит «Оплата: Взнос 1» одной фразой
    const primary = screen.getByTestId("case-primary");
    expect(within(primary).getByText("Оплата")).toBeTruthy();
    expect(within(primary).getByText("Взнос 1")).toBeTruthy();
    expect(screen.getByTestId("case-primary-title").props.accessibilityLabel).toBe("Оплата: Взнос 1");
    // остаток к оплате крупно шрифтом Golos с цифрами одной ширины (не моноширинным), срок - «до 6 сентября» и словом рядом
    const amount = screen.getByTestId("case-primary-amount");
    expect(amount).toHaveTextContent(formatPortalMoney(PAYMENT_ROW.outstanding_minor, "USD"));
    // сумма - моноширинным, как все суммы приложения (`ui/Money.tsx`, решение владельца)
    expect(flat(amount)).toMatchObject({ fontSize: 26, fontFamily: "JetBrainsMono-Bold" });
    expect(within(primary).getByText("до 6 сентября")).toBeTruthy();
    expect(screen.queryByText("Сумма:")).toBeNull();
    expect(screen.queryByText("Срок:")).toBeNull();
    // одна красная кнопка 52 pt со скруглением 16
    expect(screen.getAllByTestId(/^case-open$/)).toHaveLength(1);
    expect(flat(screen.getByTestId("case-open"))).toMatchObject({ minHeight: 52, borderRadius: 16 });
    expect(screen.getByTestId("case-next-0")).toBeTruthy();
    expect(screen.queryByTestId("case-next-1")).toBeNull();
    // «Ещё N» раскрывает остальные дела на месте, никуда не уводит
    expect(screen.getByTestId("case-more")).toHaveTextContent("Ещё 3");
    expect(screen.getByTestId("case-more").props).toMatchObject({ accessibilityRole: "button", accessibilityState: { expanded: false } });
    navigate.mockClear();
    await fireEvent.press(screen.getByTestId("case-more"));
    expect(screen.getAllByTestId(/^case-next-\d+$/)).toHaveLength(4);
    expect(screen.getByTestId("case-more")).toHaveTextContent("Свернуть");
    expect(screen.getByTestId("case-more").props.accessibilityState).toMatchObject({ expanded: true });
    await fireEvent.press(screen.getByTestId("case-more"));
    expect(screen.getAllByTestId(/^case-next-\d+$/)).toHaveLength(1);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("просрочено - красным словами «просрочено на 2 дня»; у следующих дел срок тоже словом", async () => {
    const { transport } = fakeTransport(homeHandlers("MY", five));
    await renderPortal(<HomeScreen />, testApi(transport));
    const due = await screen.findByTestId("case-primary-due");
    expect(due).toHaveTextContent("просрочено на 2 дня");
    expect(within(screen.getByTestId("case-next-0")).getByText(/через \d+ д/)).toBeTruthy();
  });

  // Читалка слышит и дату, и слова пилюли («Срок: 20.09.2026, через 12 дней»): у веба оба читаются (`pt-sr-only` и пилюля).
  it("метка строки следующего дела несёт слова пилюли: «через N дней», «просрочено на N дня», «сегодня»", async () => {
    const world = {
      student_portal_overview_v2: [OVERVIEW_ROW_EMPTY],
      student_portal_finance_v2: [
        payment("Взнос 1", "2026-09-03T08:00:00+00:00"), // просрочено на 5 дней: первое дело, кнопкой
        payment("Взнос 2", "2026-09-06T08:00:00+00:00"), // просрочено на 2 дня
        payment("Взнос 3", "2026-09-08T10:00:00+00:00"), // сегодня, 16:00
        payment("Взнос 4", "2026-09-20T08:00:00+00:00"), // через 12 дней
        payment("Взнос 5", "2026-10-01T08:00:00+00:00"),
      ],
    };
    const { transport } = fakeTransport(homeHandlers("MY", world));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("case-open");
    await fireEvent.press(screen.getByTestId("case-more"));
    expect(screen.getByTestId("case-next-0").props.accessibilityLabel).toBe("Оплата: Взнос 2. Срок: 06.09.2026, просрочено на 2 дня");
    expect(screen.getByTestId("case-next-1").props.accessibilityLabel).toBe("Оплата: Взнос 3. Срок: 08.09.2026, сегодня");
    // те же слова рисует сама пилюля строки
    expect(within(screen.getByTestId("case-next-0")).getByText("просрочено на 2 дня")).toBeTruthy();
    expect(within(screen.getByTestId("case-next-1")).getByText("сегодня")).toBeTruthy();
  });

  it("метка следующего дела со сроком «через N дней» и дело без срока: у второго слов пилюли и даты в метке нет", async () => {
    const world = {
      student_portal_overview_v2: [OVERVIEW_ROW_EMPTY],
      student_portal_finance_v2: [payment("Взнос 1", "2026-09-20T08:00:00+00:00"), payment("Взнос 2", "2026-10-01T08:00:00+00:00"), { ...PAYMENT_ROW, obligation_label: "Взнос 3", due_at: null }],
    };
    const { transport } = fakeTransport(homeHandlers("MY", world));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("case-open");
    await fireEvent.press(screen.getByTestId("case-more"));
    const labels = [0, 1].map((index) => screen.getByTestId(`case-next-${index}`).props.accessibilityLabel);
    expect(labels).toEqual(expect.arrayContaining(["Оплата: Взнос 2. Срок: 01.10.2026, через 23 дня"]));
    expect(labels.some((label) => label === "Оплата: Взнос 3")).toBe(true); // без срока - одно название, без «Срок» и слов
  });

  it.each([
    ["2026-09-08T03:00:00+00:00", /^просрочено$/], // 09:00 в Бишкеке, сейчас 11:00: срок прошёл сегодня по часам
    ["2026-09-08T10:00:00+00:00", /^сегодня$/], // 16:00: срок позже сегодня
  ])("срок сегодня %s - пилюля %s", async (dueAt, expected) => {
    const { transport } = fakeTransport(homeHandlers("MY", { student_portal_finance_v2: [payment("Взнос", dueAt)], student_portal_overview_v2: [OVERVIEW_ROW_EMPTY] }));
    await renderPortal(<HomeScreen />, testApi(transport));
    expect(await screen.findByTestId("case-primary-due")).toHaveTextContent(expected);
  });

  it("у дела без срока пилюли нет; «Срок: не указан» не рисуется", async () => {
    const { transport } = fakeTransport(homeHandlers("MY", { student_portal_overview_v2: [OVERVIEW_ROW_EMPTY], student_portal_finance_v2: [{ ...PAYMENT_ROW, due_at: null }] }));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("case-open");
    expect(screen.queryByTestId("case-primary-due")).toBeNull();
    expect(screen.queryByText(/не указан/)).toBeNull();
    expect(screen.queryByText(/^до /)).toBeNull();
    expect(screen.getByTestId("case-primary-amount")).toHaveTextContent(formatPortalMoney(PAYMENT_ROW.outstanding_minor, "USD"));
  });

  it("заголовок раздела над карточкой: 20 pt жирным, число в сером кружке; карточка без рамки, скругление 22 и мягкая тень", async () => {
    const { transport } = fakeTransport(homeHandlers("MY", five));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("case-open");
    const heading = within(screen.getByTestId("slot-case")).getByText("Что сделать сейчас");
    expect(heading.props.accessibilityRole).toBe("header");
    expect(flat(heading)).toMatchObject({ fontSize: 20, fontFamily: "GolosText-Bold" });
    const count = within(screen.getByTestId("slot-case")).getByText("5");
    expect(flat(count.parent!)).toMatchObject({ backgroundColor: lightTokens.line, borderRadius: 13 });
    const card = screen.getByTestId("case-primary").parent!;
    expect(flat(card)).toMatchObject({ backgroundColor: lightTokens.surface, borderRadius: 22, boxShadow: lightTokens.shadowCard });
    expect(flat(card).borderWidth).toBeUndefined();
  });

  it("сбой чтения дела: плашка с повтором вместо числа и «?»", async () => {
    const { transport } = fakeTransport(homeHandlers("MY", { student_portal_overview_v2: new Error("offline") }));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("card-error");
    expect(screen.queryByTestId("case-hint")).toBeNull();
    expect(within(screen.getByTestId("slot-case")).queryByText("2")).toBeNull();
  });
});

describe("«Мои вузы» лентой", () => {
  it("ширина карточки ленты: 78% списка, на широком экране не больше предела", () => {
    expect(stripCardWidth(390)).toBe(279); // iPhone 17 Pro: список 358, край следующей карточки виден
    expect(stripCardWidth(320)).toBe(225);
    expect(stripCardWidth(1024)).toBe(320);
  });

  it("лента вбок: привязка к карточкам; под названием - «город · страна»", async () => {
    const { transport } = fakeTransport(homeHandlers("MY", { student_university_favorites_v1: favorites(3) }));
    await renderPortal(<HomeScreen />, testApi(transport));
    const strip = await screen.findByTestId("home-favorites");
    expect(strip.props.horizontal).toBe(true);
    const card = screen.getByTestId(`fav-${uuidN(1)}`);
    const width = flat(card).width as number;
    expect(strip.props.snapToInterval).toBe(width + 12); // шаг ленты - карточка и промежуток
    expect(within(card).getByText("Университет 1")).toBeTruthy();
    expect(within(card).getByText("Куала-Лумпур · Малайзия")).toBeTruthy();
    // строки набора на карточке нет: наборы ушли из каталога
    expect(within(card).queryByTestId(`fav-intake-${uuidN(1)}`)).toBeNull();
    expect(screen.getByTestId(`fav-${uuidN(3)}`)).toBeTruthy();
    // новый вид: фото 280 x 180 со скруглением 18, название 17 жирным, место 14
    const photo = within(card).getByTestId(new RegExp(`^fav-photo-${uuidN(1)}`), { includeHiddenElements: true });
    expect(flat(photo).height).toBe(Math.round((width * 180) / 280));
    expect(flat(photo.parent!)).toMatchObject({ borderRadius: 18, overflow: "hidden" });
    expect(flat(within(card).getByText("Университет 1"))).toMatchObject({ fontSize: 17, fontFamily: "GolosText-Bold" });
    expect(flat(within(card).getByText("Куала-Лумпур · Малайзия")).fontSize).toBe(14);
  });

  it("«Мой список»: вкладки-чипы справа от заголовка - выбранная тёмная, вторая на поверхности с рамкой; цель нажатия 44", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId(`fav-${uuidN(1)}`);
    const universities = screen.getByTestId("tab-chip-universities");
    const programs = screen.getByTestId("tab-chip-programs");
    expect(flat(universities)).toMatchObject({ backgroundColor: lightTokens.text, borderColor: lightTokens.text, borderRadius: lightTokens.radiusChip });
    expect(flat(programs)).toMatchObject({ backgroundColor: lightTokens.surface, borderColor: lightTokens.line });
    expect(flat(within(universities).getByText("Вузы 2")).color).toBe(lightTokens.surface);
    expect(flat(screen.getByTestId("tab-programs")).minHeight).toBe(44);
    await fireEvent.press(screen.getByTestId("tab-programs"));
    expect(flat(screen.getByTestId("tab-chip-programs")).backgroundColor).toBe(lightTokens.text);
    expect(flat(screen.getByTestId("tab-chip-universities")).backgroundColor).toBe(lightTokens.surface);
  });

  it("нажатие на карточку ведёт на карточку вуза; читалка слышит название и место", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    const card = await screen.findByTestId(`fav-${uuidN(1)}`);
    expect(screen.queryByText(/Даты уточняются/)).toBeNull();
    expect(card.props.accessibilityLabel).toBe("Университет 1. Куала-Лумпур · Малайзия");
    await fireEvent.press(card);
    expect(navigate).toHaveBeenCalledWith(`/universities/${uuidN(1)}`);
  });
});

describe("approved: порядок блоков", () => {
  it.each([
    ["CN", ["slot-case", "slot-csca", "slot-list", "slot-dates"]], // Китай: учёба CSCA сразу после дела, затем список и даты
    ["MY", ["slot-case", "slot-dates", "slot-list"]], // без раздела CSCA список после дат (веб `listInColumn`)
  ])("страна %s", async (country, expected) => {
    const { transport } = fakeTransport(homeHandlers(country));
    await renderPortal(<HomeScreen />, testApi(transport, { tier: "approved" }));
    await screen.findByTestId("slot-list");
    await screen.findByText("Университет 1");
    if (country === "CN") await screen.findByTestId("csca-open");
    expect(screen.getAllByTestId(/^slot-/).map((node) => node.props.testID)).toEqual(expected);
  });
});
