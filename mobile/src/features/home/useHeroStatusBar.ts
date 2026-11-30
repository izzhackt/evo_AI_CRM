// Строка состояния «Главной» (QA 30.11.2026): шапка - тёмное фото под строкой состояния, поэтому, пока она под значками, они
// светлые; когда шапку прокрутили и под значками лист, они цвета темы (на светлой теме белые часы ложились на светлый лист и
// пропадали). Уход с вкладки возвращает цвет темы, возврат на неё ставит стиль по тому месту, где список стоит сейчас.
// Когда лист доходит до строки состояния, под ней проявляется подложка цвета страницы (`heroBackingOpacity`), и карточки
// не ложатся на часы и остров (QA 30.11.2026, D2). Пока вверху стоит карточка «Не удалось обновить уведомления», строка состояния
// стоит на её фоне, а не на фото: значки цвета темы, подложки нет.
import { setStatusBarStyle } from "expo-status-bar";
import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, type LayoutChangeEvent } from "react-native";

import { HERO_BOTTOM_GAP, HERO_PILL_HEIGHT, SHEET_OVERLAP } from "@/features/home/sheet";
import { useFocusEffect } from "@/lib/focus";
import { useCabinetStatusBarOption } from "@/lib/status-bar-option";
import { useReducedMotion } from "@/ui/motion";

type Scheme = "light" | "dark";
export type BarStyle = "light" | "dark";

/** Значки по теме приложения, как у стеков (useStatusBarStyle): светлые в тёмной теме, тёмные в светлой. */
export function themeBarStyle(scheme: Scheme): BarStyle {
  return scheme === "dark" ? "light" : "dark";
}

/**
 * Подложка под строкой состояния и цвет значков идут от одного места: верха листа на экране (`sheetTop - scrollY`). Нижнее и самое
 * заметное в шапке - белая пилюля шага: её верх стоит на `PILL_ABOVE_SHEET` выше верха листа. Когда лист поднялся настолько, что
 * верх пилюли вошёл в строку состояния (верх листа выше `insetTop + PILL_ABOVE_SHEET` от верха экрана), подложка начинает
 * проявляться; когда пилюля ушла в строку целиком (верх листа выше `insetTop + HERO_BOTTOM_GAP`), подложка сплошная: часы и значки
 * не лежат на пилюле, а заголовок первого блока листа (на 16 pt ниже верха листа) приходит уже под сплошную подложку. На середине
 * проявления (подложка наполовину) значки меняют цвет на цвета темы.
 */
const PILL_ABOVE_SHEET = HERO_BOTTOM_GAP + HERO_PILL_HEIGHT;

/** Положение верха листа, при котором подложка ещё прозрачна (`clear`), наполовину (`half`: значки меняют цвет) и уже сплошная (`solid`). */
function backingStops(insetTop: number): Readonly<{ clear: number; half: number; solid: number }> {
  const clear = insetTop + PILL_ABOVE_SHEET;
  const solid = insetTop + HERO_BOTTOM_GAP;
  return { clear, half: (clear + solid) / 2, solid };
}

/**
 * Что под значками строки состояния. Верх окна стоит на `scrollY` пунктов от начала списка; пока верх листа (`sheetTop` - низ
 * шапки без захода листа) ниже середины проявления подложки, под значками шапка, и они светлые. Место листа ещё неизвестно (шапка
 * не разложена) - экран открывается у верха, под значками шапка.
 */
export function heroBarStyle({ scrollY, sheetTop, insetTop, scheme, covered = false }: Readonly<{ scrollY: number; sheetTop: number | null; insetTop: number; scheme: Scheme; covered?: boolean }>): BarStyle {
  // Карточка сверху (`covered`) закрыла и фото: под значками её фон цвета страницы.
  if (covered) return themeBarStyle(scheme);
  return sheetTop === null || scrollY + backingStops(insetTop).half < sheetTop ? "light" : themeBarStyle(scheme);
}

/**
 * Непрозрачность подложки цвета страницы под строкой состояния (QA 30.11.2026, D2): 0, пока верх пилюли ещё ниже строки состояния
 * (фото во всю ширину, у верха прокрутки подложки нет); растёт вместе с подъёмом листа; 1, когда пилюля целиком под строкой. С
 * «Уменьшить движение» (`stepped`) подложка появляется сразу, в тот же миг, когда значки меняют цвет. Карточка сверху (`covered`)
 * строку состояния уже закрыла: подложки нет.
 */
export function heroBackingOpacity({ scrollY, sheetTop, insetTop, covered = false, stepped = false }: Readonly<{ scrollY: number; sheetTop: number | null; insetTop: number; covered?: boolean; stepped?: boolean }>): number {
  if (covered || sheetTop === null || insetTop <= 0) return 0;
  const edge = sheetTop - scrollY;
  const { clear, half, solid } = backingStops(insetTop);
  if (stepped) return edge <= half ? 1 : 0;
  return Math.min(1, Math.max(0, (clear - edge) / (clear - solid)));
}

/**
 * Стиль строки состояния по прокрутке «Главной». Экран отдаёт сюда положение прокрутки (`onScrollY` списка) и раскладку блока
 * шапки в списке (`onHeroLayout`). Строку трогаем только при смене стиля и только пока вкладка в фокусе: события прокрутки идут
 * каждые 16 мс, а инерция прокрутки может договорить и после ухода на другую вкладку.
 */
export function useHeroStatusBar({ scheme, insetTop, covered = false }: Readonly<{ scheme: Scheme; insetTop: number; /** Сверху стоит карточка: строка состояния на её фоне, а не на фото. */ covered?: boolean }>) {
  const scrollY = useRef(0);
  const sheetTop = useRef<number | null>(null);
  const focused = useRef(false);
  const stepped = useReducedMotion();
  // Подложка под строкой состояния: значение идёт по прокрутке (каждое событие), поэтому это Animated.Value, а не состояние экрана.
  const [backing] = useState(() => new Animated.Value(0));
  const backingNow = useRef(0);
  // Стиль, который «Главная» поставила в этот заход на вкладку; `null` - ещё не ставила.
  const shown = useRef<BarStyle | null>(null);
  const setOption = useCabinetStatusBarOption();
  // Android и iPhone ведут значки по-разному: вызов `setStatusBarStyle` и стиль экрана навигатора (`lib/status-bar-option.ts`) - ставим оба.
  const setBar = useCallback(
    (style: BarStyle) => {
      setStatusBarStyle(style);
      setOption(style);
    },
    [setOption],
  );

  const apply = useCallback(() => {
    if (!focused.current) return;
    const opacity = heroBackingOpacity({ scrollY: scrollY.current, sheetTop: sheetTop.current, insetTop, covered, stepped });
    if (opacity !== backingNow.current) {
      backingNow.current = opacity;
      backing.setValue(opacity);
    }
    const next = heroBarStyle({ scrollY: scrollY.current, sheetTop: sheetTop.current, insetTop, scheme, covered });
    if (next === shown.current) return;
    shown.current = next;
    setBar(next);
  }, [backing, covered, insetTop, scheme, setBar, stepped]);

  // Карточка сверху встала или ушла, «Уменьшить движение» включили, отступ сверху сменился: подложка и значки пересчитываются на месте,
  // без ожидания следующего события прокрутки (`apply` ничего не делает, пока вкладка не в фокусе).
  useEffect(() => apply(), [apply]);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      shown.current = null;
      apply();
      return () => {
        focused.current = false;
        shown.current = null;
        setBar(themeBarStyle(scheme));
      };
    }, [apply, scheme, setBar]),
  );
  // Тему сменили не на «Главной» (в «Профиле»): стиль экрана навигатора поставила «Главная», и без этого на других вкладках он
  // остался бы от прежней темы.
  const lastScheme = useRef(scheme);
  useEffect(() => {
    if (lastScheme.current === scheme) return;
    lastScheme.current = scheme;
    if (!focused.current) setBar(themeBarStyle(scheme));
  }, [scheme, setBar]);

  const onScrollY = useCallback(
    (y: number) => {
      scrollY.current = y;
      apply();
    },
    [apply],
  );
  const onHeroLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { y, height } = event.nativeEvent.layout;
      sheetTop.current = y + height - SHEET_OVERLAP;
      apply();
    },
    [apply],
  );
  return { onScrollY, onHeroLayout, backing };
}
