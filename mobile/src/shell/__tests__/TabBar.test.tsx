import { act, fireEvent, render, within } from "@testing-library/react-native";
import type { BottomTabBarProps } from "expo-router/js-tabs";
import { useEffect, useSyncExternalStore } from "react";
import { BackHandler, Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { PortalApiProvider } from "@/api/PortalApi";
import { LangProvider } from "@/i18n/LangProvider";
import { TabBar } from "@/shell/TabBar";
import { TAB_BAR_CLEARANCE, useTabBarClearance } from "@/shell/useTabBarClearance";
import { ThemeProvider } from "@/theme/ThemeProvider";
import { createSignal } from "@/test-fixtures/reactive-signal";
import { testApi } from "@/test-fixtures/render";

let mockPathname = "/home";
jest.mock("expo-router", () => ({ usePathname: () => mockPathname }));
let mockUnread: number | null = null;
jest.mock("@/api/PortalPoll", () => ({ usePortalUnread: () => mockUnread }));
let mockWindowWidth = 393;
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: mockWindowWidth, height: 852, scale: 2, fontScale: 1 }),
}));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };
const names = ["home", "documents", "messages", "study", "more", "english", "payments"];
const routes = names.map((name) => ({ key: `${name}-key`, name }));

function propsAt(current: string, navigateToTab = jest.fn()): BottomTabBarProps {
  return { state: { index: names.indexOf(current), routes }, navigateToTab, descriptors: {} } as unknown as BottomTabBarProps;
}

const apis = {
  approved: testApi(async () => ({ data: null, error: null, status: 200 }), { tier: "approved" }),
  assisted: testApi(async () => ({ data: null, error: null, status: 200 }), { tier: "assisted" }),
};

function Clearance() {
  return <Text testID="clearance">{String(useTabBarClearance())}</Text>;
}

async function renderWith(tier: "approved" | "assisted", ui: React.ReactElement) {
  return await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <LangProvider initial="ru">
          <PortalApiProvider api={apis[tier]}>{ui}</PortalApiProvider>
        </LangProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

beforeEach(() => {
  mockPathname = "/home";
  mockUnread = null;
  mockWindowWidth = 393;
});

describe("панель-капсула: вкладки по уровню (новый вид, 30.11.2026)", () => {
  it("assisted: пять вкладок, запас под панель", async () => {
    const bar = await renderWith("assisted", <TabBar {...propsAt("home")} />);
    for (const id of ["home", "documents", "messages", "study", "more"]) expect(bar.getByTestId(`tab-${id}`)).toBeTruthy();
    const clearance = await renderWith("assisted", <Clearance />);
    expect(clearance.getByTestId("clearance")).toHaveTextContent(String(TAB_BAR_CLEARANCE));
  });

  it("approved: три вкладки - Главная, Учёба, Ещё; «Документов» и «Чатов» нет, запас под панель тоже есть", async () => {
    const bar = await renderWith("approved", <TabBar {...propsAt("home")} />);
    for (const id of ["home", "study", "more"]) expect(bar.getByTestId(`tab-${id}`)).toBeTruthy();
    expect(bar.queryByTestId("tab-documents")).toBeNull();
    expect(bar.queryByTestId("tab-messages")).toBeNull();
    const clearance = await renderWith("approved", <Clearance />);
    expect(clearance.getByTestId("clearance")).toHaveTextContent(String(TAB_BAR_CLEARANCE));
  });

  it("в беседе (с командой и с Эви) панели нет", async () => {
    // Сначала проверка не пуста: на обычном экране панель по этому же ключу находится (прежняя проверка `queryByRole("tablist")` не находила её нигде).
    const shown = await renderWith("assisted", <TabBar {...propsAt("home")} />);
    expect(shown.getByTestId("tab-bar")).toBeTruthy();
    await shown.unmount();
    for (const path of ["/messages/chat", "/professions/evi"]) {
      mockPathname = path;
      const bar = await renderWith("assisted", <TabBar {...propsAt("messages")} />);
      expect(bar.queryByTestId("tab-bar")).toBeNull();
      expect(bar.queryByTestId("tab-home")).toBeNull();
      await bar.unmount();
    }
  });
});

describe("открытая вкладка: тёмная плашка с подписью, у остальных только значок", () => {
  it("подпись видна только у открытой вкладки, имя есть у всех", async () => {
    const bar = await renderWith("assisted", <TabBar {...propsAt("home")} />);
    expect(bar.getByTestId("tab-home-label")).toHaveTextContent("Главная");
    for (const id of ["documents", "messages", "study", "more"]) expect(bar.queryByTestId(`tab-${id}-label`)).toBeNull();
    expect(bar.getByTestId("tab-messages")).toHaveAccessibleName("Чаты");
    expect(bar.getByTestId("tab-study")).toHaveAccessibleName("Учёба");
    expect(bar.getByTestId("tab-more")).toHaveAccessibleName("Ещё");
    expect(bar.getByTestId("tab-home").props.accessibilityState).toMatchObject({ selected: true });
    expect(bar.getByTestId("tab-icon-home-filled")).toBeTruthy();
  });

  it("подпись открытой вкладки растёт с крупным шрифтом не больше, чем у прежней панели (1.3), а не вдвое", async () => {
    const bar = await renderWith("assisted", <TabBar {...propsAt("home")} />);
    expect(bar.getByTestId("tab-home-label").props.maxFontSizeMultiplier).toBe(1.3);
  });

  it("раздел, открытый с «Главной» (`from=home`), оставляет горящей «Главную», а не «Ещё»", async () => {
    mockPathname = "/payments";
    const fromHome = [...routes.slice(0, 6), { key: "payments-key", name: "payments", params: { from: "home" } }];
    const bar = await renderWith("assisted", <TabBar {...({ state: { index: 6, routes: fromHome }, navigateToTab: jest.fn(), descriptors: {} } as unknown as BottomTabBarProps)} />);
    expect(bar.getByTestId("tab-home").props.accessibilityState).toMatchObject({ selected: true });
    expect(bar.getByTestId("tab-more").props.accessibilityState).toMatchObject({ selected: false });
    expect(bar.getByTestId("tab-home-label")).toHaveTextContent("Главная");
    // то же место, из оглавления: «Ещё»
    const fromMore = await renderWith("assisted", <TabBar {...propsAt("payments")} />);
    expect(fromMore.getByTestId("tab-more").props.accessibilityState).toMatchObject({ selected: true });
  });

  it("разделы «Учёбы» и «Ещё» подсвечивают свою вкладку", async () => {
    mockPathname = "/english";
    const study = await renderWith("assisted", <TabBar {...propsAt("english")} />);
    expect(study.getByTestId("tab-study").props.accessibilityState).toMatchObject({ selected: true });
    expect(study.getByTestId("tab-study-label")).toHaveTextContent("Учёба");
    mockPathname = "/payments";
    const more = await renderWith("assisted", <TabBar {...propsAt("payments")} />);
    expect(more.getByTestId("tab-more").props.accessibilityState).toMatchObject({ selected: true });
  });
});

describe("нажатие на вкладку", () => {
  it("другая вкладка - переход на её экран", async () => {
    const navigateToTab = jest.fn();
    const bar = await renderWith("assisted", <TabBar {...propsAt("home", navigateToTab)} />);
    await fireEvent.press(bar.getByTestId("tab-documents"));
    expect(navigateToTab).toHaveBeenCalledWith("documents-key");
  });

  it("из раздела «Учёбы» нажатие на «Учёбу» возвращает к её оглавлению", async () => {
    mockPathname = "/english";
    const navigateToTab = jest.fn();
    const bar = await renderWith("assisted", <TabBar {...propsAt("english", navigateToTab)} />);
    await fireEvent.press(bar.getByTestId("tab-study"));
    expect(navigateToTab).toHaveBeenCalledWith("study-key");
  });

  it("открытая вкладка (не «Чаты») - ничего не происходит", async () => {
    const navigateToTab = jest.fn();
    const bar = await renderWith("assisted", <TabBar {...propsAt("home", navigateToTab)} />);
    await fireEvent.press(bar.getByTestId("tab-home"));
    expect(navigateToTab).not.toHaveBeenCalled();
  });
});

describe("«Чаты»: число новых словами, кружок читалке не виден", () => {
  it("имя со словами веба, число в имени один раз, в кружке 99+ у больших", async () => {
    mockUnread = 3;
    const bar = await renderWith("assisted", <TabBar {...propsAt("home")} />);
    const tab = bar.getByTestId("tab-messages");
    expect(tab).toHaveAccessibleName("Чаты, Новых уведомлений: 3");
    expect(within(tab).queryAllByText(/\d/)).toHaveLength(0);
    const badge = bar.getByTestId("tab-messages-badge", { includeHiddenElements: true });
    expect(badge.props.accessibilityElementsHidden).toBe(true);
    expect(badge.props.importantForAccessibility).toBe("no-hide-descendants");
    expect(badge).toHaveTextContent("3");
    mockUnread = 120;
    const big = await renderWith("assisted", <TabBar {...propsAt("home")} />);
    expect(big.getByTestId("tab-messages")).toHaveAccessibleName("Чаты, Новых уведомлений: 120");
    expect(big.getByTestId("tab-messages-badge", { includeHiddenElements: true })).toHaveTextContent("99+");
  });

  it("без новых кружка нет", async () => {
    const bar = await renderWith("assisted", <TabBar {...propsAt("home")} />);
    expect(bar.queryByTestId("tab-messages-badge", { includeHiddenElements: true })).toBeNull();
  });
});

describe("узкий телефон (iPhone SE, 320 pt)", () => {
  it("у открытой вкладки только залитый значок без подписи; имя вкладки остаётся для читалки", async () => {
    mockWindowWidth = 320;
    mockPathname = "/documents";
    const bar = await renderWith("assisted", <TabBar {...propsAt("documents")} />);
    expect(bar.queryByTestId("tab-documents-label")).toBeNull();
    expect(bar.getByTestId("tab-icon-documents-filled")).toBeTruthy();
    expect(bar.getByTestId("tab-documents")).toHaveAccessibleName("Документы");
    expect(bar.getByTestId("tab-documents").props.accessibilityState).toMatchObject({ selected: true });
  });
});

describe("«Назад» Android: обработчик панели подписан один раз", () => {
  it("перерисовка с новой `navigateToTab` (как у expo-router 58 при каждой смене состояния оболочки) подписку не повторяет; размонтирование её снимает", async () => {
    const remove = jest.fn();
    const spy = jest.spyOn(BackHandler, "addEventListener").mockImplementation((() => ({ remove })) as never);
    try {
      const view = await renderWith("assisted", <TabBar {...propsAt("home")} />);
      await act(async () => undefined);
      expect(spy).toHaveBeenCalledTimes(1);
      for (let at = 0; at < 3; at += 1) {
        await view.rerender(
          <SafeAreaProvider initialMetrics={metrics}>
            <ThemeProvider>
              <LangProvider initial="ru">
                <PortalApiProvider api={apis.assisted}>
                  <TabBar {...propsAt("more", jest.fn())} />
                </PortalApiProvider>
              </LangProvider>
            </ThemeProvider>
          </SafeAreaProvider>,
        );
        await act(async () => undefined);
      }
      expect(spy).toHaveBeenCalledTimes(1);
      await view.unmount();
      expect(remove).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it("обработчик берёт СВЕЖИЕ `state` и `navigateToTab`: с раздела «Ещё» ведёт в «Ещё» через актуальную функцию, а не через ту, что была при подписке", async () => {
    let handler: () => boolean = () => false;
    const spy = jest.spyOn(BackHandler, "addEventListener").mockImplementation(((_event: string, fn: () => boolean) => {
      handler = fn;
      return { remove: () => undefined };
    }) as never);
    try {
      const first = jest.fn();
      const view = await renderWith("assisted", <TabBar {...propsAt("home", first)} />);
      await act(async () => undefined);
      expect(handler()).toBe(false); // «Главная»: решает навигатор
      const second = jest.fn();
      mockPathname = "/payments";
      await view.rerender(
        <SafeAreaProvider initialMetrics={metrics}>
          <ThemeProvider>
            <LangProvider initial="ru">
              <PortalApiProvider api={apis.assisted}>
                <TabBar {...propsAt("payments", second)} />
              </PortalApiProvider>
            </LangProvider>
          </ThemeProvider>
        </SafeAreaProvider>,
      );
      await act(async () => undefined);
      expect(handler()).toBe(true);
      expect(second).toHaveBeenCalledWith("more-key");
      expect(first).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  // Подписка идёт после первой отрисовки, в продолжении промиса (`TabBar.tsx`). Панель, которую убрали раньше, чем оно сработало (выход
  // из кабинета, смена корневого экрана в том же проходе эффектов), не должна оставить за собой подписчика: он ответил бы `true` на
  // «Назад» уже без панели (код-ревью 01.12, мутация N31: защиту `cancelled` никто не проверял).
  it("панель убрана до продолжения промиса: подписчик не остаётся, а при обычной жизни подписывается ровно один раз", async () => {
    // Панель с родителем, который убирает её в том же проходе эффектов: эффект ребёнка (подписка в очереди) идёт раньше эффекта родителя.
    const removed = createSignal();
    function BarGoneAfterMount() {
      const version = useSyncExternalStore(removed.subscribe, removed.version);
      useEffect(() => removed.emit(), []);
      return version > 0 ? null : <TabBar {...propsAt("home")} />;
    }
    const flushPromises = async () => {
      await act(async () => undefined);
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    const remove = jest.fn();
    const spy = jest.spyOn(BackHandler, "addEventListener").mockImplementation((() => ({ remove })) as never);
    try {
      // контроль: на месте панель подписывается один раз и снимает подписку, когда её убирают
      const living = await renderWith("assisted", <TabBar {...propsAt("home")} />);
      await flushPromises();
      expect(spy).toHaveBeenCalledTimes(1);
      expect(remove).not.toHaveBeenCalled();
      await living.unmount();
      expect(remove).toHaveBeenCalledTimes(1);

      spy.mockClear();
      remove.mockClear();
      const gone = await renderWith("assisted", <BarGoneAfterMount />);
      expect(gone.queryByTestId("tab-bar")).toBeNull();
      await flushPromises();
      expect(spy).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});
