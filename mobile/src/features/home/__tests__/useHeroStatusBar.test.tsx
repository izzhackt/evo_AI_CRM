// Строка состояния «Главной» по прокрутке (QA 30.11.2026): светлые значки, пока под ними тёмная шапка; прокрутили на лист -
// цвета темы; уход с вкладки возвращает цвет темы, возврат ставит стиль по месту прокрутки.
import { act, renderHook } from "@testing-library/react-native";
import type { LayoutChangeEvent } from "react-native";

import { heroBarStyle, themeBarStyle, useHeroStatusBar } from "@/features/home/useHeroStatusBar";

jest.mock("expo-status-bar", () => ({ setStatusBarStyle: jest.fn() }));
// Фокус вкладки ведёт тест: общий `useFocusEffect` из jest.setup.ts срабатывает только при монтировании. Здесь `__focus()`
// запускает последний эффект фокуса, `__blur()` снимает его - как уход на другую вкладку и возврат.
jest.mock("@/lib/focus", () => {
  const state: { effect: (() => void | (() => void)) | null; cleanup: void | (() => void) } = { effect: null, cleanup: undefined };
  return {
    __focus: () => {
      state.cleanup = state.effect?.();
    },
    __blur: () => {
      state.cleanup?.();
      state.cleanup = undefined;
    },
    useFocusEffect: (effect: () => void | (() => void)) => {
      state.effect = effect;
    },
  };
});

const focusMock = jest.requireMock("@/lib/focus") as { __focus: () => void; __blur: () => void };
const focus = () => act(async () => focusMock.__focus());
const blur = () => act(async () => focusMock.__blur());
const setStatusBarStyle = (jest.requireMock("expo-status-bar") as { setStatusBarStyle: jest.Mock }).setStatusBarStyle;
const heroLayout = (height: number, y = 0) => ({ nativeEvent: { layout: { x: 0, y, width: 390, height } } }) as LayoutChangeEvent;

beforeEach(() => setStatusBarStyle.mockClear());

describe("что под значками строки состояния", () => {
  // шапка 380: лист заходит на неё на 28 и начинается на 352; значки - на середине строки состояния 47
  const at = (scrollY: number, scheme: "light" | "dark" = "light", sheetTop: number | null = 352) => heroBarStyle({ scrollY, sheetTop, insetTop: 47, scheme });

  it("пока середина строки над листом - светлые; лист дошёл до неё - цвета темы", () => {
    expect(at(0)).toBe("light");
    expect(at(328)).toBe("light"); // 328 + 23.5 < 352
    expect(at(328.5)).toBe("dark"); // ровно на верху листа
    expect(at(1500)).toBe("dark");
  });

  it("«резинка» iPhone у верха (отрицательный сдвиг) - под значками шапка", () => {
    expect(at(-60)).toBe("light");
  });

  it("тёмная тема: лист тёмный, значки светлые везде", () => {
    expect(at(0, "dark")).toBe("light");
    expect(at(1500, "dark")).toBe("light");
  });

  it("шапка ещё не разложена - экран открывается у верха, значки светлые", () => {
    expect(at(1500, "light", null)).toBe("light");
  });

  it("цвет темы - как у стеков: тёмные значки на светлой теме, светлые на тёмной", () => {
    expect(themeBarStyle("light")).toBe("dark");
    expect(themeBarStyle("dark")).toBe("light");
  });
});

describe("useHeroStatusBar", () => {
  it("тему сменили на другой вкладке (в «Профиле»): значки сразу по новой теме, а не от прежней", async () => {
    const { rerender } = await renderHook((props: { scheme: "light" | "dark" }) => useHeroStatusBar({ scheme: props.scheme, insetTop: 47 }), { initialProps: { scheme: "light" } });
    await focus();
    await blur();
    setStatusBarStyle.mockClear();
    await rerender({ scheme: "dark" });
    expect(setStatusBarStyle.mock.calls).toEqual([["light"]]);
  });

  it("фокус - светлые; прокрутили на лист - тёмные один раз; назад к шапке - светлые", async () => {
    const { result } = await renderHook(() => useHeroStatusBar({ scheme: "light", insetTop: 47 }));
    await focus();
    expect(setStatusBarStyle.mock.calls).toEqual([["light"]]);
    await act(async () => result.current.onHeroLayout(heroLayout(380)));
    await act(async () => result.current.onScrollY(400));
    await act(async () => result.current.onScrollY(600));
    await act(async () => result.current.onScrollY(900));
    expect(setStatusBarStyle.mock.calls).toEqual([["light"], ["dark"]]);
    await act(async () => result.current.onScrollY(10));
    expect(setStatusBarStyle.mock.calls).toEqual([["light"], ["dark"], ["light"]]);
  });

  it("уход с вкладки возвращает цвет темы; прокрутка без фокуса строку не трогает; возврат - стиль по месту прокрутки", async () => {
    const { result } = await renderHook(() => useHeroStatusBar({ scheme: "light", insetTop: 47 }));
    await focus();
    await act(async () => result.current.onHeroLayout(heroLayout(380)));
    await blur();
    expect(setStatusBarStyle).toHaveBeenLastCalledWith("dark");
    setStatusBarStyle.mockClear();
    // инерция прокрутки договорила уже на другой вкладке: её строкой правит та вкладка
    await act(async () => result.current.onScrollY(900));
    await act(async () => result.current.onScrollY(10));
    await act(async () => result.current.onScrollY(900));
    expect(setStatusBarStyle).not.toHaveBeenCalled();
    // вернулись: список стоит на листе - значки цвета темы, а не светлые
    await focus();
    expect(setStatusBarStyle.mock.calls).toEqual([["dark"]]);
    await act(async () => result.current.onScrollY(0));
    expect(setStatusBarStyle).toHaveBeenLastCalledWith("light");
  });

  it("раскладка шапки после прокрутки (выросла от крупного шрифта) пересчитывает стиль на месте", async () => {
    const { result } = await renderHook(() => useHeroStatusBar({ scheme: "light", insetTop: 47 }));
    await focus();
    await act(async () => result.current.onHeroLayout(heroLayout(380)));
    await act(async () => result.current.onScrollY(400));
    expect(setStatusBarStyle).toHaveBeenLastCalledWith("dark");
    await act(async () => result.current.onHeroLayout(heroLayout(480))); // лист теперь на 452: под значками снова шапка
    expect(setStatusBarStyle).toHaveBeenLastCalledWith("light");
  });

  it("тёмная тема: прокрутка ничего не меняет, уход оставляет светлые", async () => {
    const { result } = await renderHook(() => useHeroStatusBar({ scheme: "dark", insetTop: 47 }));
    await focus();
    await act(async () => result.current.onHeroLayout(heroLayout(380)));
    await act(async () => result.current.onScrollY(900));
    expect(setStatusBarStyle.mock.calls).toEqual([["light"]]);
    await blur();
    expect(setStatusBarStyle.mock.calls).toEqual([["light"], ["light"]]);
  });
});
