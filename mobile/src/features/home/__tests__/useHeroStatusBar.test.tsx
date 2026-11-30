// Строка состояния «Главной» по прокрутке (QA 30.11.2026): светлые значки, пока под ними тёмная шапка; прокрутили на лист -
// цвета темы; уход с вкладки возвращает цвет темы, возврат ставит стиль по месту прокрутки.
import { act, renderHook } from "@testing-library/react-native";
import type { Animated, LayoutChangeEvent } from "react-native";

import { heroBackingOpacity, heroBarStyle, themeBarStyle, useHeroStatusBar } from "@/features/home/useHeroStatusBar";
import { setReducedMotionForTests } from "@/ui/motion";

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

  it("сверху стоит карточка («Не удалось обновить уведомления»): под значками её фон цвета страницы, а не фото - значки цвета темы, даже у верха", () => {
    expect(heroBarStyle({ scrollY: 0, sheetTop: 352, insetTop: 47, scheme: "light", covered: true })).toBe("dark");
    expect(heroBarStyle({ scrollY: 0, sheetTop: 352, insetTop: 47, scheme: "dark", covered: true })).toBe("light");
    expect(heroBarStyle({ scrollY: 0, sheetTop: null, insetTop: 47, scheme: "light", covered: true })).toBe("dark");
  });
});

describe("подложка под строкой состояния: фото целое у верха, при прокрутке лист проявляет подложку (QA 30.11.2026, D2)", () => {
  // iPhone с островом: строка состояния 62; шапка 380, лист начинается на 352
  const at = (scrollY: number, extra: Partial<Parameters<typeof heroBackingOpacity>[0]> = {}) => heroBackingOpacity({ scrollY, sheetTop: 352, insetTop: 62, ...extra });

  it("у верха прокрутки, на «резинке» вниз и пока лист ниже строки состояния с запасом - подложки нет (фото во всю ширину)", () => {
    for (const scrollY of [-80, 0, 100, 200, 273]) expect(at(scrollY)).toBe(0);
  });

  it("лист идёт к строке состояния: подложка растёт только вверх и становится сплошной, когда верх листа на трети строки", () => {
    const steps = [275, 290, 305, 320, 335, 350, 360].map((scrollY) => at(scrollY));
    expect(steps.every((value, index) => index === 0 || value >= steps[index - 1]!)).toBe(true);
    expect(steps[0]).toBeGreaterThan(0);
    expect(at(352 - 62 / 3)).toBeCloseTo(1, 6);
    expect(at(352)).toBe(1);
    expect(at(1500)).toBe(1);
  });

  it("к моменту, когда заголовок первого блока (на 16 pt ниже верха листа) доходит до часов, подложка уже почти сплошная", () => {
    // заголовок налезает на часы, когда его верх выше 35 pt от верха экрана, то есть верх листа выше 19 pt
    expect(at(352 - 19)).toBeGreaterThan(0.9);
    // и значки меняют цвет (середина строки) уже на плотной подложке
    expect(at(352 - 31)).toBeGreaterThan(0.75);
  });

  it("«Уменьшить движение»: ступенька, без промежуточных значений; включается в тот же миг, когда значки меняют цвет", () => {
    expect(at(352 - 32, { stepped: true })).toBe(0);
    expect(at(352 - 31, { stepped: true })).toBe(1);
    expect(at(0, { stepped: true })).toBe(0);
    expect(at(1500, { stepped: true })).toBe(1);
  });

  it("нечего подкладывать: шапка не разложена, безопасной зоны нет, сверху карточка", () => {
    expect(at(1500, { sheetTop: null })).toBe(0);
    expect(at(1500, { insetTop: 0 })).toBe(0);
    expect(at(1500, { covered: true })).toBe(0);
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

describe("useHeroStatusBar: подложка и карточка сверху", () => {
  // Текущее число `Animated.Value` (внутренний `__getValue`: публичного чтения у значения нет).
  const value = (backing: Animated.Value) => (backing as unknown as { __getValue: () => number }).__getValue();
  /** Тест движения: настройка «Уменьшить движение» выключена на время теста; экран размонтируется ДО возврата настройки (иначе обновление вне `act`). */
  async function moving<T extends { unmount: () => Promise<void> | void }>(render: () => Promise<T>, run: (view: T) => Promise<void>) {
    setReducedMotionForTests(false);
    const view = await render();
    try {
      await run(view);
    } finally {
      await view.unmount();
      setReducedMotionForTests(true);
    }
  }

  it("`backing` идёт за прокруткой: 0 у верха, растёт у листа, 1 на листе; вернулись к шапке - снова 0", async () => {
    await moving(
      () => renderHook(() => useHeroStatusBar({ scheme: "light", insetTop: 62 })),
      async ({ result }) => {
        await focus();
        await act(async () => result.current.onHeroLayout(heroLayout(380)));
        expect(value(result.current.backing)).toBe(0);
        await act(async () => result.current.onScrollY(310));
        const partial = value(result.current.backing);
        expect(partial).toBeGreaterThan(0);
        expect(partial).toBeLessThan(1);
        await act(async () => result.current.onScrollY(900));
        expect(value(result.current.backing)).toBe(1);
        await act(async () => result.current.onScrollY(10));
        expect(value(result.current.backing)).toBe(0);
      },
    );
  });

  it("«Уменьшить движение»: подложка включается ступенькой", async () => {
    const { result } = await renderHook(() => useHeroStatusBar({ scheme: "light", insetTop: 62 }));
    await focus();
    await act(async () => result.current.onHeroLayout(heroLayout(380)));
    await act(async () => result.current.onScrollY(310));
    expect(value(result.current.backing)).toBe(0);
    await act(async () => result.current.onScrollY(322));
    expect(value(result.current.backing)).toBe(1);
  });

  it("вне фокуса прокрутка подложку не трогает", async () => {
    await moving(
      () => renderHook(() => useHeroStatusBar({ scheme: "light", insetTop: 62 })),
      async ({ result }) => {
        await act(async () => result.current.onHeroLayout(heroLayout(380)));
        await act(async () => result.current.onScrollY(900));
        expect(value(result.current.backing)).toBe(0);
      },
    );
  });

  it("карточка сверху встала, пока «Главная» прокручена на лист: подложка гаснет (строку закрыла сама карточка); карточка ушла - всё как по прокрутке", async () => {
    await moving(
      () => renderHook((props: { covered: boolean }) => useHeroStatusBar({ scheme: "dark", insetTop: 62, covered: props.covered }), { initialProps: { covered: false } }),
      async ({ result, rerender }) => {
        await focus();
        await act(async () => result.current.onHeroLayout(heroLayout(380)));
        await act(async () => result.current.onScrollY(900));
        expect(value(result.current.backing)).toBe(1);
        await rerender({ covered: true });
        expect(value(result.current.backing)).toBe(0);
        await act(async () => result.current.onScrollY(2));
        expect(value(result.current.backing)).toBe(0);
        await rerender({ covered: false });
        expect(value(result.current.backing)).toBe(0);
        await act(async () => result.current.onScrollY(900));
        expect(value(result.current.backing)).toBe(1);
      },
    );
  });

  it("светлая тема, карточка сверху у верха прокрутки: значки тёмные (на фоне карточки), а не белые на светлом", async () => {
    const { result } = await renderHook(() => useHeroStatusBar({ scheme: "light", insetTop: 62, covered: true }));
    await focus();
    await act(async () => result.current.onHeroLayout(heroLayout(380)));
    await act(async () => result.current.onScrollY(0));
    expect(setStatusBarStyle).toHaveBeenCalled();
    expect(setStatusBarStyle.mock.calls.every((call) => call[0] === "dark")).toBe(true);
  });
});
