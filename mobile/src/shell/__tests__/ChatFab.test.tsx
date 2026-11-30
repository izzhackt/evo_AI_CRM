import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { PortalApiProvider } from "@/api/PortalApi";
import { LangProvider } from "@/i18n/LangProvider";
import { ChatFab } from "@/shell/ChatFab";
import { CHAT_FAB_GAP, CHAT_FAB_MAX, CHAT_FAB_MIN, DOCK_EDGE, TAB_BAR_BODY, chatFabVisible, isConversationPath, tabBarDock, tabBarShown } from "@/shell/chat-fab-rules";
import { reportTabBarHeight } from "@/shell/tab-bar-metrics";
import { ThemeProvider } from "@/theme/ThemeProvider";
import { testApi } from "@/test-fixtures/render";

const mockNavigate = jest.fn();
let mockPathname = "/home";
jest.mock("expo-router", () => ({ usePathname: () => mockPathname, router: { navigate: (...args: unknown[]) => mockNavigate(...args) } }));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };
const PHONE = { right: 0, bottom: 34 };
const ID = "66666666-6666-4666-8666-666666666666";

async function renderFab(tier: "approved" | "assisted", lang: "ru" | "ky" = "ru") {
  return await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <LangProvider initial={lang}>
          <PortalApiProvider api={testApi(async () => ({ data: null, error: null, status: 200 }), { tier })}>
            <ChatFab />
          </PortalApiProvider>
        </LangProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

describe("кнопка «Написать EVO» в ряду панели вкладок", () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockPathname = "/home";
  });

  it("правила показа (как веб Shell.tsx): у assisted на экранах с панелью, кроме списка «Входящих» и «Что нового»; не в беседе и не у approved", () => {
    expect(chatFabVisible("assisted", "/home")).toBe(true);
    expect(chatFabVisible("assisted", "/universities/abc")).toBe(true);
    // список «Входящих» и лента: вход в беседу уже есть на экране (веб прячет кнопку на /portal/messages)
    expect(chatFabVisible("assisted", "/messages")).toBe(false);
    expect(chatFabVisible("assisted", "/messages/updates")).toBe(false);
    // экраны решения: прочитав ответ куратора, студент пишет команде оттуда
    expect(chatFabVisible("assisted", `/messages/reply/${ID}`)).toBe(true);
    expect(chatFabVisible("assisted", `/messages/document-decision/${ID}`)).toBe(true);
    expect(chatFabVisible("assisted", `/messages/package-decision/${ID}`)).toBe(true);
    expect(chatFabVisible("assisted", "/professions")).toBe(true);
    // беседы: панели нет, и кнопки нет
    expect(chatFabVisible("assisted", "/messages/chat")).toBe(false);
    expect(chatFabVisible("assisted", "/professions/evi")).toBe(false);
    // approved: чата нет (и панели нет)
    expect(chatFabVisible("approved", "/home")).toBe(false);
    expect(chatFabVisible("approved", `/messages/reply/${ID}`)).toBe(false);
  });

  it("кнопка бывает только там, где есть панель: на экранах без панели ей негде встать", () => {
    for (const path of ["/home", "/documents", "/messages", "/messages/updates", "/messages/chat", "/universities/abc", "/professions", "/professions/evi", "/profile"]) {
      if (chatFabVisible("assisted", path)) expect(tabBarShown("assisted", path)).toBe(true);
      expect(chatFabVisible("approved", path)).toBe(false);
    }
  });

  it("беседы без панели вкладок: с командой и с Эви", () => {
    expect(isConversationPath("/messages/chat")).toBe(true);
    expect(isConversationPath("/professions/evi")).toBe(true);
    expect(isConversationPath("/professions")).toBe(false);
    expect(isConversationPath("/professions/evi/x")).toBe(false);
  });

  it("диаметр - высота панели в пределах 52-64 (цель нажатия не меньше 44); пока панель не измерена - обычная высота", () => {
    const size = (bar: number) => tabBarDock("assisted", "/home", bar, PHONE).fab?.size;
    expect(size(0)).toBe(TAB_BAR_BODY); // первый кадр
    expect(size(Number.NaN)).toBe(TAB_BAR_BODY);
    expect(size(62)).toBe(62);
    expect(size(58)).toBe(58);
    expect(size(40)).toBe(CHAT_FAB_MIN);
    expect(size(90)).toBe(CHAT_FAB_MAX); // крупный шрифт растит панель, кнопка не раздувается
    expect(CHAT_FAB_MIN).toBeGreaterThanOrEqual(44);
  });

  it("значок растёт с кнопкой чуть-чуть: 24 у 52, 26 у 62 и 64", () => {
    const icon = (bar: number) => tabBarDock("assisted", "/home", bar, PHONE).fab?.iconSize;
    expect(icon(52)).toBe(24);
    expect(icon(58)).toBe(25);
    expect(icon(62)).toBe(26);
    expect(icon(90)).toBe(26);
  });

  it("одно правило для панели и кнопки: кнопка у правого края и по центру панели, панель кончается за зазор 8 до кнопки", () => {
    for (const bar of [0, 40, 62, 70, 84, 100, 140]) {
      for (const safeBottom of [0, 12, 34]) {
        for (const safeRight of [0, 20]) {
          const dock = tabBarDock("assisted", "/home", bar, { right: safeRight, bottom: safeBottom });
          const fab = dock.fab;
          if (!fab) throw new Error("кнопка должна быть");
          const height = bar > 0 ? bar : TAB_BAR_BODY;
          expect(dock.bar).toEqual({ left: DOCK_EDGE, right: fab.right + fab.size + CHAT_FAB_GAP, bottom: Math.max(safeBottom, DOCK_EDGE) });
          expect(fab.right).toBe(Math.max(safeRight, DOCK_EDGE));
          expect(fab.bottom + fab.size / 2).toBe(dock.bar.bottom + height / 2); // центр кнопки на центре панели
        }
      }
    }
  });

  it("кнопки нет: панель во всю ширину с отступами 12, места справа не оставляет", () => {
    expect(tabBarDock("approved", "/home", 62, PHONE)).toEqual({ bar: { left: DOCK_EDGE, right: DOCK_EDGE, bottom: 34 }, fab: null });
    expect(tabBarDock("assisted", "/messages/chat", 62, PHONE)).toEqual({ bar: { left: DOCK_EDGE, right: DOCK_EDGE, bottom: 34 }, fab: null });
  });

  it("кнопка с именем «Написать EVO» ведёт в беседу", async () => {
    await renderFab("assisted");
    const button = screen.getByRole("button", { name: "Написать EVO" });
    await fireEvent.press(button);
    expect(mockNavigate).toHaveBeenCalledWith("/messages/chat");
  });

  it("KY: доступное имя на кыргызском", async () => {
    await renderFab("assisted", "ky");
    expect(screen.getByTestId("chat-fab").props.accessibilityLabel).toBe("EVO'го жазуу");
  });

  it("на «Входящих» и в «Что нового» кнопки нет, как на сайте", async () => {
    for (const path of ["/messages", "/messages/updates"]) {
      mockPathname = path;
      await renderFab("assisted");
      expect(screen.queryByLabelText("Написать EVO")).toBeNull();
      await screen.unmount();
    }
  });

  it("в беседе и у approved кнопки нет", async () => {
    mockPathname = "/messages/chat";
    await renderFab("assisted");
    expect(screen.queryByTestId("chat-fab")).toBeNull();
    await screen.unmount();
    mockPathname = "/home";
    await renderFab("approved");
    expect(screen.queryByTestId("chat-fab")).toBeNull();
  });

  describe("кнопка в оболочке читает высоту панели", () => {
    afterEach(() => reportTabBarHeight(0));

    it("не измерена: диаметр обычной высоты; панель выше: кнопка растёт до 64 и остаётся по центру; панель ушла: снова обычная", async () => {
      const anchor = () => StyleSheet.flatten(screen.getByTestId("chat-fab-anchor").props.style) as { right: number; bottom: number };
      const button = () => StyleSheet.flatten(screen.getByTestId("chat-fab").props.style) as { width: number; height: number; borderRadius: number };
      await renderFab("assisted");
      expect(anchor()).toMatchObject({ right: DOCK_EDGE, bottom: 34 });
      expect(button()).toMatchObject({ width: TAB_BAR_BODY, height: TAB_BAR_BODY, borderRadius: TAB_BAR_BODY / 2 });
      await act(async () => reportTabBarHeight(80));
      expect(button()).toMatchObject({ width: CHAT_FAB_MAX, height: CHAT_FAB_MAX, borderRadius: CHAT_FAB_MAX / 2 });
      expect(anchor().bottom + CHAT_FAB_MAX / 2).toBe(34 + 80 / 2);
      await act(async () => reportTabBarHeight(0));
      expect(anchor()).toMatchObject({ right: DOCK_EDGE, bottom: 34 });
      expect(button().width).toBe(TAB_BAR_BODY);
    });
  });
});
