// «Главная»: карточки не ложатся на часы и остров, когда лист доходит до строки состояния (QA 30.11.2026, D2). Под строкой состояния
// проявляется полоса цвета страницы высотой с безопасную зону сверху; у верха прокрутки она прозрачна, и фото шапки остаётся во всю
// ширину. Прокрутку ведёт `useHeroStatusBar` (чистые правила - в `useHeroStatusBar.test.tsx`), здесь - то, что видит экран: полоса
// стоит всегда, не ловит нажатий, красится токеном страницы текущей темы, идёт за прокруткой и гаснет, когда сверху стоит карточка
// сбоя опроса (строку состояния тогда закрыла сама карточка).
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

import { HomeScreen } from "@/features/home/HomeScreen";
import { reportTopNoticeHeight } from "@/shell/top-chrome";
import { darkTokens, lightTokens } from "@/theme/tokens.generated";
import { setReducedMotionForTests } from "@/ui/motion";
import { homeHandlers, restoreNow, setNow } from "@/test-fixtures/home";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { fakeTransport } from "@/test-fixtures/universities";

jest.mock("@/config", () => ({ getConfig: () => ({ supabaseUrl: "http://localhost:46421", supabasePublishableKey: "k", portalBaseUrl: "http://localhost:46430" }) }));
jest.mock("expo-router", () => ({ router: { navigate: jest.fn() }, useLocalSearchParams: jest.fn(() => ({})) }));
jest.mock("expo-file-system", () => jest.requireActual("@/test-fixtures/memory-file-system").memoryFileSystem());

const backing = () => screen.getByTestId("home-status-backing", { includeHiddenElements: true });
const style = () => StyleSheet.flatten(backing().props.style) as Record<string, unknown>;
const scrollTo = (y: number) => act(async () => fireEvent.scroll(screen.getByTestId("screen-scroll"), { nativeEvent: { contentOffset: { y } } }));
/** Раскладка шапки: 380 pt, лист начинается на 352 (как на устройстве). */
const layoutHero = () => act(async () => fireEvent(screen.getByTestId("home-screen"), "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 380 } } }));

beforeEach(async () => {
  jest.requireMock("expo-file-system").__files.clear();
  await AsyncStorage.clear();
  setNow("2026-09-08T05:00:00Z");
});
afterEach(() => {
  restoreNow();
  reportTopNoticeHeight(0);
});

describe("подложка под строкой состояния «Главной»", () => {
  it("полоса стоит всегда: высота - безопасная зона сверху, цвет - фон страницы, нажатий не ловит и читалке не видна", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("hero-photo", { includeHiddenElements: true });
    expect(style()).toMatchObject({ position: "absolute", top: 0, left: 0, right: 0, height: 47, backgroundColor: lightTokens.bg });
    expect(backing().props.pointerEvents).toBe("none");
    expect(backing().props.accessibilityElementsHidden).toBe(true);
    // у верха прокрутки она прозрачна: фото шапки идёт до самого верха
    expect(style().opacity).toBe(0);
  });

  it("тёмная тема: полоса цвета тёмной страницы", async () => {
    await AsyncStorage.setItem("evo.theme", "dark");
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("hero-photo", { includeHiddenElements: true });
    await waitFor(() => expect(style().backgroundColor).toBe(darkTokens.bg));
  });

  it("лист дошёл до строки состояния: полоса становится сплошной, вернулись к верху - снова прозрачна (при «Уменьшить движение» ступенькой)", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("hero-photo", { includeHiddenElements: true });
    await layoutHero();
    await scrollTo(200);
    expect(style().opacity).toBe(0);
    await scrollTo(340);
    expect(style().opacity).toBe(1);
    await scrollTo(900);
    expect(style().opacity).toBe(1);
    await scrollTo(0);
    expect(style().opacity).toBe(0);
  });

  it("с движением полоса проявляется плавно: между «ещё нет» и «сплошная» есть промежуточные значения", async () => {
    setReducedMotionForTests(false);
    try {
      const { transport } = fakeTransport(homeHandlers("MY"));
      const view = await renderPortal(<HomeScreen />, testApi(transport));
      await screen.findByTestId("hero-photo", { includeHiddenElements: true });
      await layoutHero();
      await scrollTo(300);
      const partial = style().opacity as number;
      expect(partial).toBeGreaterThan(0);
      expect(partial).toBeLessThan(1);
      await scrollTo(900);
      expect(style().opacity).toBe(1);
      await view.unmount();
    } finally {
      setReducedMotionForTests(true);
    }
  });

  it("сверху стоит карточка «Не удалось обновить уведомления»: строку состояния закрыла она, полоса не нужна и не закрывает шапку под карточкой", async () => {
    const { transport } = fakeTransport(homeHandlers("MY"));
    await renderPortal(<HomeScreen />, testApi(transport));
    await screen.findByTestId("hero-photo", { includeHiddenElements: true });
    await layoutHero();
    await scrollTo(900);
    expect(style().opacity).toBe(1);
    await act(async () => reportTopNoticeHeight(40));
    expect(style().opacity).toBe(0);
    await act(async () => reportTopNoticeHeight(0));
    expect(style().opacity).toBe(1);
  });
});
