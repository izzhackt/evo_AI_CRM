import { fireEvent, render, within } from "@testing-library/react-native";
import type { BottomTabBarProps } from "expo-router/js-tabs";
import { Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { PortalApiProvider } from "@/api/PortalApi";
import { LangProvider } from "@/i18n/LangProvider";
import { TabBar } from "@/shell/TabBar";
import { TAB_BAR_CLEARANCE, useTabBarClearance } from "@/shell/useTabBarClearance";
import { ThemeProvider } from "@/theme/ThemeProvider";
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
    for (const path of ["/messages/chat", "/professions/evi"]) {
      mockPathname = path;
      const bar = await renderWith("assisted", <TabBar {...propsAt("messages")} />);
      expect(bar.queryByRole("tablist")).toBeNull();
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
