// Строка состояния «Главной» по прокрутке (QA 30.11.2026): светлые значки, пока под ними тёмная шапка; шапка пошла под строку
// состояния - подложка и цвета темы; уход с вкладки возвращает цвет темы, возврат ставит стиль по месту прокрутки.
import { act, renderHook } from "@testing-library/react-native";
import type { Animated } from "react-native";

import { HERO_TOP_GAP } from "@/features/home/sheet";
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

beforeEach(() => setStatusBarStyle.mockClear());

describe("что под значками строки состояния", () => {
  // Строка состояния 47: подложка проявляется на прокрутке от 8 (ряд логотипа коснулся строки) до 8 + 23,5; значки меняют цвет,
  // когда она проявилась на четверть: 8 + 0,25 * 23,5 = 13,875.
  const at = (scrollY: number, scheme: "light" | "dark" = "light") => heroBarStyle({ scrollY, insetTop: 47, scheme });

  it("у верха и пока подложка проявилась меньше, чем на четверть, - светлые (под ними тёмное фото); дальше - цвета темы", () => {
    expect(at(0)).toBe("light");
    expect(at(HERO_TOP_GAP)).toBe("light"); // ряд логотипа только коснулся строки состояния
    expect(at(13.8)).toBe("light");
    expect(at(13.9)).toBe("dark");
    expect(at(1500)).toBe("dark");
  });

  it("«резинка» iPhone у верха (отрицательный сдвиг) - под значками фото", () => {
    expect(at(-60)).toBe("light");
  });

  it("тёмная тема: подложка тёмная, значки светлые везде", () => {
    expect(at(0, "dark")).toBe("light");
    expect(at(1500, "dark")).toBe("light");
  });

  it("цвет темы - как у стеков: тёмные значки на светлой теме, светлые на тёмной", () => {
    expect(themeBarStyle("light")).toBe("dark");
    expect(themeBarStyle("dark")).toBe("light");
  });

  it("сверху стоит карточка («Не удалось обновить уведомления»): под значками её фон цвета страницы, а не фото - значки цвета темы, даже у верха", () => {
    expect(heroBarStyle({ scrollY: 0, insetTop: 47, scheme: "light", covered: true })).toBe("dark");
    expect(heroBarStyle({ scrollY: 0, insetTop: 47, scheme: "dark", covered: true })).toBe("light");
  });

  it("безопасной зоны нет (части экрана в тестах): значки меняют цвет на тех же первых пунктах прокрутки, без деления на нуль", () => {
    expect(heroBarStyle({ scrollY: 0, insetTop: 0, scheme: "light" })).toBe("light");
    expect(heroBarStyle({ scrollY: 9, insetTop: 0, scheme: "light" })).toBe("dark");
  });
});

describe("подложка под строкой состояния: фото целое у верха, шапка уходит под строку - подложка проявляется (QA 30.11.2026, D2)", () => {
  // iPhone с островом: строка состояния 62. Подложка проявляется на прокрутке от 8 до 39 (8 + 62 / 2).
  const at = (scrollY: number, extra: Partial<Parameters<typeof heroBackingOpacity>[0]> = {}) => heroBackingOpacity({ scrollY, insetTop: 62, ...extra });

  it("у верха прокрутки, на «резинке» вниз и пока ряд логотипа не коснулся строки состояния - подложки нет (фото во всю ширину)", () => {
    for (const scrollY of [-80, 0, 4, HERO_TOP_GAP]) expect(at(scrollY)).toBe(0);
  });

  it("шапка идёт под строку состояния: подложка растёт только вверх и становится сплошной, когда ряд логотипа ушёл за значки", () => {
    const steps = [9, 15, 20, 25, 30, 35, 39].map((scrollY) => at(scrollY));
    expect(steps.every((value, index) => index === 0 || value >= steps[index - 1]!)).toBe(true);
    expect(steps[0]).toBeGreaterThan(0);
    expect(steps[0]).toBeLessThan(0.1);
    expect(at(8 + 15.5)).toBeCloseTo(0.5, 6);
    expect(at(39)).toBeCloseTo(1, 6);
    expect(at(1500)).toBe(1);
  });

  it("всё, что идёт под часы, приходит под густую подложку: ряд логотипа и колокольчика - под почти сплошную, остальная шапка и лист - под сплошную", () => {
    // Ряд стоит на 8 ниже строки состояния (верх на 70 pt), логотип на 6 pt ниже верха ряда; нижняя кромка значков - около 42 pt:
    // логотип доходит до значков при прокрутке 70 + 6 - 42 = 34.
    expect(at(34)).toBeGreaterThan(0.8);
    // Заголовок «Здравствуйте» стоит на 87 pt ниже верха ряда, отсчёт и пилюля шага ещё ниже: до значков они доходят после 100 pt.
    expect(at(100)).toBe(1);
  });

  it("«Уменьшить движение»: ступенька, без промежуточных значений; включается в тот же миг, когда значки меняют цвет (четверть проявления)", () => {
    // 8 + 0,25 * 31 = 15,75
    expect(at(15.7, { stepped: true })).toBe(0);
    expect(at(15.8, { stepped: true })).toBe(1);
    expect(at(0, { stepped: true })).toBe(0);
    expect(at(1500, { stepped: true })).toBe(1);
    const icons = (scrollY: number) => heroBarStyle({ scrollY, insetTop: 62, scheme: "light" });
    expect(icons(15.7)).toBe("light");
    expect(icons(15.8)).toBe("dark");
  });

  it("нечего подкладывать: безопасной зоны нет, сверху карточка", () => {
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

  it("фокус - светлые; прокрутили - тёмные один раз; назад к верху - светлые", async () => {
    const { result } = await renderHook(() => useHeroStatusBar({ scheme: "light", insetTop: 47 }));
    await focus();
    expect(setStatusBarStyle.mock.calls).toEqual([["light"]]);
    await act(async () => result.current.onScrollY(40));
    await act(async () => result.current.onScrollY(400));
    await act(async () => result.current.onScrollY(900));
    expect(setStatusBarStyle.mock.calls).toEqual([["light"], ["dark"]]);
    await act(async () => result.current.onScrollY(2));
    expect(setStatusBarStyle.mock.calls).toEqual([["light"], ["dark"], ["light"]]);
  });

  it("уход с вкладки возвращает цвет темы; прокрутка без фокуса строку не трогает; возврат - стиль по месту прокрутки", async () => {
    const { result } = await renderHook(() => useHeroStatusBar({ scheme: "light", insetTop: 47 }));
    await focus();
    await blur();
    expect(setStatusBarStyle).toHaveBeenLastCalledWith("dark");
    setStatusBarStyle.mockClear();
    // инерция прокрутки договорила уже на другой вкладке: её строкой правит та вкладка
    await act(async () => result.current.onScrollY(900));
    await act(async () => result.current.onScrollY(2));
    await act(async () => result.current.onScrollY(900));
    expect(setStatusBarStyle).not.toHaveBeenCalled();
    // вернулись: список прокручен - значки цвета темы, а не светлые
    await focus();
    expect(setStatusBarStyle.mock.calls).toEqual([["dark"]]);
    await act(async () => result.current.onScrollY(0));
    expect(setStatusBarStyle).toHaveBeenLastCalledWith("light");
  });

  it("отступ сверху сменился (поворот экрана): стиль пересчитывается на месте, без ожидания прокрутки", async () => {
    const { result, rerender } = await renderHook((props: { insetTop: number }) => useHeroStatusBar({ scheme: "light", insetTop: props.insetTop }), { initialProps: { insetTop: 47 } });
    await focus();
    await act(async () => result.current.onScrollY(14)); // при 47 четверть проявления на 13,875: значки уже цвета темы
    expect(setStatusBarStyle).toHaveBeenLastCalledWith("dark");
    await rerender({ insetTop: 62 }); // при 62 четверть на 15,75: на прокрутке 14 подложка ещё слабее
    expect(setStatusBarStyle).toHaveBeenLastCalledWith("light");
  });

  it("тёмная тема: прокрутка ничего не меняет, уход оставляет светлые", async () => {
    const { result } = await renderHook(() => useHeroStatusBar({ scheme: "dark", insetTop: 47 }));
    await focus();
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

  it("`backing` идёт за прокруткой: 0 у верха, растёт, пока шапка уходит под строку, 1 дальше; вернулись к верху - снова 0", async () => {
    await moving(
      () => renderHook(() => useHeroStatusBar({ scheme: "light", insetTop: 62 })),
      async ({ result }) => {
        await focus();
        expect(value(result.current.backing)).toBe(0);
        await act(async () => result.current.onScrollY(20));
        const partial = value(result.current.backing);
        expect(partial).toBeGreaterThan(0);
        expect(partial).toBeLessThan(1);
        await act(async () => result.current.onScrollY(900));
        expect(value(result.current.backing)).toBe(1);
        await act(async () => result.current.onScrollY(2));
        expect(value(result.current.backing)).toBe(0);
      },
    );
  });

  it("«Уменьшить движение»: подложка включается ступенькой", async () => {
    const { result } = await renderHook(() => useHeroStatusBar({ scheme: "light", insetTop: 62 }));
    await focus();
    await act(async () => result.current.onScrollY(15));
    expect(value(result.current.backing)).toBe(0);
    await act(async () => result.current.onScrollY(16));
    expect(value(result.current.backing)).toBe(1);
  });

  it("вне фокуса прокрутка подложку не трогает", async () => {
    await moving(
      () => renderHook(() => useHeroStatusBar({ scheme: "light", insetTop: 62 })),
      async ({ result }) => {
        await act(async () => result.current.onScrollY(900));
        expect(value(result.current.backing)).toBe(0);
      },
    );
  });

  it("карточка сверху встала, пока «Главная» прокручена: подложка гаснет (строку закрыла сама карточка); карточка ушла - всё как по прокрутке", async () => {
    await moving(
      () => renderHook((props: { covered: boolean }) => useHeroStatusBar({ scheme: "dark", insetTop: 62, covered: props.covered }), { initialProps: { covered: false } }),
      async ({ result, rerender }) => {
        await focus();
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
    await act(async () => result.current.onScrollY(0));
    expect(setStatusBarStyle).toHaveBeenCalled();
    expect(setStatusBarStyle.mock.calls.every((call) => call[0] === "dark")).toBe(true);
  });
});
