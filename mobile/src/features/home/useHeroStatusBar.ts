// Строка состояния «Главной» (QA 30.11.2026): шапка - тёмное фото под строкой состояния, поэтому, пока она под значками, они
// светлые; когда шапку прокрутили и под значками лист, они цвета темы (на светлой теме белые часы ложились на светлый лист и
// пропадали). Уход с вкладки возвращает цвет темы, возврат на неё ставит стиль по тому месту, где список стоит сейчас.
import { setStatusBarStyle } from "expo-status-bar";
import { useCallback, useEffect, useRef } from "react";
import type { LayoutChangeEvent } from "react-native";

import { SHEET_OVERLAP } from "@/features/home/sheet";
import { useFocusEffect } from "@/lib/focus";
import { useCabinetStatusBarOption } from "@/lib/status-bar-option";

type Scheme = "light" | "dark";
export type BarStyle = "light" | "dark";

/** Значки по теме приложения, как у стеков (useStatusBarStyle): светлые в тёмной теме, тёмные в светлой. */
export function themeBarStyle(scheme: Scheme): BarStyle {
  return scheme === "dark" ? "light" : "dark";
}

/**
 * Что под значками строки состояния. Верх окна стоит на `scrollY` пунктов от начала списка, значки - на середине строки
 * (`insetTop / 2`); пока это место выше листа (`sheetTop` - низ шапки без захода листа), под значками шапка, и они светлые.
 * Место листа ещё неизвестно (шапка не разложена) - экран открывается у верха, под значками шапка.
 */
export function heroBarStyle({ scrollY, sheetTop, insetTop, scheme }: Readonly<{ scrollY: number; sheetTop: number | null; insetTop: number; scheme: Scheme }>): BarStyle {
  return sheetTop === null || scrollY + insetTop / 2 < sheetTop ? "light" : themeBarStyle(scheme);
}

/**
 * Стиль строки состояния по прокрутке «Главной». Экран отдаёт сюда положение прокрутки (`onScrollY` списка) и раскладку блока
 * шапки в списке (`onHeroLayout`). Строку трогаем только при смене стиля и только пока вкладка в фокусе: события прокрутки идут
 * каждые 16 мс, а инерция прокрутки может договорить и после ухода на другую вкладку.
 */
export function useHeroStatusBar({ scheme, insetTop }: Readonly<{ scheme: Scheme; insetTop: number }>) {
  const scrollY = useRef(0);
  const sheetTop = useRef<number | null>(null);
  const focused = useRef(false);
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
    const next = heroBarStyle({ scrollY: scrollY.current, sheetTop: sheetTop.current, insetTop, scheme });
    if (next === shown.current) return;
    shown.current = next;
    setBar(next);
  }, [insetTop, scheme, setBar]);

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
  return { onScrollY, onHeroLayout };
}
