import { act, fireEvent, render, within } from "@testing-library/react-native";
import type { BottomTabBarProps } from "expo-router/js-tabs";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { LangProvider } from "@/i18n/LangProvider";
import { BADGE_MAX_FONT_SCALE } from "@/shell/badge";
import { ChatFab } from "@/shell/ChatFab";
import { CHAT_FAB_GAP, CHAT_FAB_MAX, DOCK_EDGE, TAB_BAR_BODY } from "@/shell/chat-fab-rules";
import { TabBar } from "@/shell/TabBar";
import { reportTabBarHeight, useMeasuredTabBarHeight } from "@/shell/tab-bar-metrics";
import { TAB_BAR_CLEARANCE, useTabBarClearance } from "@/shell/useTabBarClearance";
import { ThemeProvider } from "@/theme/ThemeProvider";
import { PortalApiProvider } from "@/api/PortalApi";
import { testApi } from "@/test-fixtures/render";
import { StyleSheet, Text } from "react-native";

let mockPathname = "/home";
jest.mock("expo-router", () => ({ usePathname: () => mockPathname }));
let mockUnread: number | null = null;
jest.mock("@/api/PortalPoll", () => ({ usePortalUnread: () => mockUnread }));
// Уровень с панелью, но без чата (сегодня такого нет: у approved одна вкладка): панель без кнопки рядом.
let mockApprovedTabBar = false;
jest.mock("@/shell/sections", () => {
  const actual = jest.requireActual("@/shell/sections");
  return { ...actual, hasTabBar: (tier: string) => (tier === "approved" && mockApprovedTabBar) || actual.hasTabBar(tier) };
});

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };
const routes = ["home", "documents", "messages"].map((name) => ({ key: name, name }));
const props = { state: { index: 0, routes }, navigateToTab: jest.fn() } as unknown as BottomTabBarProps;

function Clearance() {
  return <Text testID="clearance">{String(useTabBarClearance())}</Text>;
}

const apis = { approved: testApi(async () => ({ data: null, error: null, status: 200 }), { tier: "approved" }), assisted: testApi(async () => ({ data: null, error: null, status: 200 }), { tier: "assisted" }) };

function wrapFor(tier: "approved" | "assisted", ui: React.ReactElement) {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <LangProvider initial="ru">
          <PortalApiProvider api={apis[tier]}>{ui}</PortalApiProvider>
        </LangProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

async function renderWith(tier: "approved" | "assisted", ui: React.ReactElement) {
  return await render(wrapFor(tier, ui));
}

describe("панель вкладок и нижний запас: одно правило hasTabBar", () => {
  it("approved: панель не рисуется и запаса под неё нет", async () => {
    const bar = await renderWith("approved", <TabBar {...props} />);
    expect(bar.queryByTestId("tab-home")).toBeNull();
    expect(bar.queryByRole("tablist")).toBeNull();
    const clearance = await renderWith("approved", <Clearance />);
    expect(clearance.getByTestId("clearance")).toHaveTextContent("0");
  });
  it("assisted: панель есть и запас равен её высоте", async () => {
    const bar = await renderWith("assisted", <TabBar {...props} />);
    expect(bar.getByTestId("tab-home")).toBeTruthy();
    const clearance = await renderWith("assisted", <Clearance />);
    expect(clearance.getByTestId("clearance")).toHaveTextContent(String(TAB_BAR_CLEARANCE));
  });
});

describe("вкладка «Входящие»: число непрочитанного словами и открытая вкладка без плашки", () => {
  beforeEach(() => {
    mockUnread = null;
  });

  it("с числом: имя вкладки со словами веба, кружок читалке не виден, у больших 99+", async () => {
    mockUnread = 3;
    const bar = await renderWith("assisted", <TabBar {...props} />);
    const tab = bar.getByTestId("tab-messages");
    expect(tab.props.accessibilityLabel).toBe("Входящие, Новых уведомлений: 3");
    const badge = bar.getByTestId("tab-messages-badge", { includeHiddenElements: true });
    expect(badge.props.accessibilityElementsHidden).toBe(true);
    expect(badge).toHaveTextContent("3");
    mockUnread = 120;
    const big = await renderWith("assisted", <TabBar {...props} />);
    expect(big.getByTestId("tab-messages").props.accessibilityLabel).toBe("Входящие, Новых уведомлений: 120");
    expect(big.getByTestId("tab-messages-badge", { includeHiddenElements: true })).toHaveTextContent("99+");
  });

  it("число в имени вкладки ровно один раз: цифра кружка в дереве доступности отдельно не читается (QA 22: было «2, 2, Входящие»)", async () => {
    mockUnread = 2;
    const bar = await renderWith("assisted", <TabBar {...props} />);
    const tab = bar.getByTestId("tab-messages");
    // имя, которое читает читалка: слова и число в одной подписи
    expect(tab).toHaveAccessibleName("Входящие, Новых уведомлений: 2");
    expect(String(tab.props.accessibilityLabel).match(/2/g)).toHaveLength(1);
    // внутри вкладки читалке не остаётся ни одной цифры: кружок скрыт от дерева доступности, иначе число прозвучало бы дважды
    expect(within(tab).queryAllByText(/\d/)).toHaveLength(0);
    const badge = bar.getByTestId("tab-messages-badge", { includeHiddenElements: true });
    expect(badge.props.accessibilityElementsHidden).toBe(true);
    expect(badge.props.importantForAccessibility).toBe("no-hide-descendants");
    expect(badge.props.accessibilityLabel).toBeUndefined(); // у кружка нет и своего имени (раньше он звучал голой цифрой)
  });

  it("то же при большом числе: в имени настоящее число один раз, в кружке 99+ читалке не виден", async () => {
    mockUnread = 120;
    const bar = await renderWith("assisted", <TabBar {...props} />);
    const tab = bar.getByTestId("tab-messages");
    expect(tab).toHaveAccessibleName("Входящие, Новых уведомлений: 120");
    expect(String(tab.props.accessibilityLabel).match(/120/g)).toHaveLength(1);
    expect(within(tab).queryAllByText(/\d/)).toHaveLength(0);
  });

  it("без числа: подписи нет, кружка нет; у других вкладок подписи не бывает", async () => {
    const bar = await renderWith("assisted", <TabBar {...props} />);
    expect(bar.getByTestId("tab-messages").props.accessibilityLabel).toBeUndefined();
    expect(bar.queryByTestId("tab-messages-badge", { includeHiddenElements: true })).toBeNull();
    mockUnread = 5;
    const withCount = await renderWith("assisted", <TabBar {...props} />);
    expect(withCount.getByTestId("tab-home").props.accessibilityLabel).toBeUndefined();
  });

  it("открытая вкладка выделена цветом и весом, а не плашкой (веб, телефон: aria-current без фона)", async () => {
    const bar = await renderWith("assisted", <TabBar {...props} />);
    const flat = (node: ReturnType<typeof bar.getByTestId>) => Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean));
    expect(flat(bar.getByTestId("tab-home")).backgroundColor).toBeUndefined();
    expect(bar.getByTestId("tab-home").props.accessibilityState).toMatchObject({ selected: true });
    expect(bar.getByTestId("tab-documents").props.accessibilityState).toMatchObject({ selected: false });
  });
});

describe("высота панели уходит кнопке «Написать EVO» (диаметр и место по центру)", () => {
  afterEach(() => reportTabBarHeight(0));
  const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 366, height } } });
  function Height() {
    return <Text testID="measured">{String(useMeasuredTabBarHeight())}</Text>;
  }

  it("после раскладки панель сообщает высоту, при размонтировании снимает её", async () => {
    const view = await renderWith(
      "assisted",
      <>
        <TabBar {...props} />
        <Height />
      </>,
    );
    expect(view.getByTestId("measured")).toHaveTextContent("0");
    await fireEvent(view.getByTestId("tab-bar"), "layout", layout(88));
    expect(view.getByTestId("measured")).toHaveTextContent("88");
    await view.unmount();
    // размонтированная панель сняла высоту сама (тест её не трогает): новый читатель видит 0, а не 88
    const after = await renderWith("assisted", <Height />);
    expect(after.getByTestId("measured")).toHaveTextContent("0");
  });

  it("панели нет (approved): ничего не сообщается, измеренная высота 0", async () => {
    reportTabBarHeight(70); // осталось от прежней панели
    const view = await renderWith(
      "approved",
      <>
        <TabBar {...props} />
        <Height />
      </>,
    );
    expect(view.getByTestId("measured")).toHaveTextContent("0");
  });
});

describe("панель оставляет справа место под кнопку «Написать EVO»", () => {
  afterEach(async () => {
    // панель и кнопка ещё на экране и подписаны на высоту: сброс будит их, поэтому внутри act
    await act(async () => reportTabBarHeight(0));
    mockPathname = "/home";
    mockApprovedTabBar = false;
  });
  const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 288, height } } });
  const box = (view: Awaited<ReturnType<typeof renderWith>>, testID: string) => StyleSheet.flatten(view.getByTestId(testID).props.style) as { left?: number; right: number; bottom: number; width?: number };
  const shell = (tier: "approved" | "assisted") =>
    renderWith(
      tier,
      <>
        <TabBar {...props} />
        <ChatFab />
      </>,
    );

  it("кнопка есть: справа у панели место под кнопку и зазор 8, кнопка встаёт ровно в него и по центру панели", async () => {
    const view = await shell("assisted");
    // до раскладки: обычная высота панели и такой же диаметр
    expect(box(view, "tab-bar-anchor")).toMatchObject({ position: "absolute", left: DOCK_EDGE, right: DOCK_EDGE + TAB_BAR_BODY + CHAT_FAB_GAP, bottom: 34 });
    for (const height of [TAB_BAR_BODY, 80]) {
      await fireEvent(view.getByTestId("tab-bar"), "layout", layout(height));
      const bar = box(view, "tab-bar-anchor");
      const anchor = box(view, "chat-fab-anchor");
      const size = box(view, "chat-fab").width ?? 0;
      expect(size).toBe(Math.min(height, CHAT_FAB_MAX));
      expect(anchor.right).toBe(DOCK_EDGE);
      expect(bar.right - (anchor.right + size)).toBe(CHAT_FAB_GAP); // правый край панели за 8 до кнопки: не накладываются
      expect(anchor.bottom + size / 2).toBe(bar.bottom + height / 2); // центр кнопки на центре панели
    }
  });

  it.each(["/messages", "/messages/updates"])("на %s кнопки нет, как на сайте: панель занимает её место справа", async (path) => {
    mockPathname = path;
    const inbox = await shell("assisted");
    expect(box(inbox, "tab-bar-anchor")).toMatchObject({ left: DOCK_EDGE, right: DOCK_EDGE, bottom: 34 });
    expect(inbox.queryByTestId("chat-fab")).toBeNull();
  });

  it("смена вкладки на «Входящие» и обратно: панель меняет ширину на месте, кнопка возвращается в своё место", async () => {
    const view = await shell("assisted");
    const reserved = DOCK_EDGE + TAB_BAR_BODY + CHAT_FAB_GAP;
    expect(box(view, "tab-bar-anchor").right).toBe(reserved);
    mockPathname = "/messages";
    await view.rerender(
      wrapFor(
        "assisted",
        <>
          <TabBar {...props} />
          <ChatFab />
        </>,
      ),
    );
    expect(box(view, "tab-bar-anchor").right).toBe(DOCK_EDGE);
    expect(view.queryByTestId("chat-fab")).toBeNull();
    mockPathname = "/home";
    await view.rerender(
      wrapFor(
        "assisted",
        <>
          <TabBar {...props} />
          <ChatFab />
        </>,
      ),
    );
    expect(box(view, "tab-bar-anchor").right).toBe(reserved);
    expect(view.getByRole("button", { name: "Написать EVO" })).toBeTruthy();
  });

  it("кнопки нет: панель во всю ширину, места справа не оставляет", async () => {
    mockApprovedTabBar = true;
    const view = await shell("approved");
    expect(box(view, "tab-bar-anchor")).toMatchObject({ left: DOCK_EDGE, right: DOCK_EDGE, bottom: 34 });
    expect(view.queryByTestId("chat-fab")).toBeNull();
  });

  it("в беседе нет ни панели, ни кнопки", async () => {
    mockPathname = "/messages/chat";
    const view = await shell("assisted");
    expect(view.queryByTestId("tab-bar")).toBeNull();
    expect(view.queryByTestId("chat-fab")).toBeNull();
  });
});

describe("кружок «Входящих» при крупном шрифте", () => {
  beforeEach(() => {
    mockUnread = 12;
  });
  afterEach(() => {
    mockUnread = null;
  });

  it("цифра не обрезается и кружок не раздувается: высота минимальная, а не жёсткая, масштаб числа ограничен", async () => {
    const bar = await renderWith("assisted", <TabBar {...props} />);
    const badge = bar.getByTestId("tab-messages-badge", { includeHiddenElements: true });
    const style = Object.assign({}, ...[badge.props.style].flat(Infinity).filter(Boolean)) as Record<string, unknown>;
    expect(style.minHeight).toBe(18);
    expect(style.height).toBeUndefined(); // раньше было height: 18, и цифра при крупном шрифте обрезалась
    const digits = within(badge).getByText("12", { includeHiddenElements: true });
    expect(digits.props.maxFontSizeMultiplier).toBe(BADGE_MAX_FONT_SCALE);
  });
});
