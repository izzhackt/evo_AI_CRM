// Строка состояния «Главной» (QA 30.11.2026): шапка - тёмное фото под строкой состояния, поэтому, пока она под значками, они
// светлые; когда шапку прокрутили и под значками лист, они цвета темы (на светлой теме белые часы ложились на светлый лист и
// пропадали). Уход с вкладки возвращает цвет темы, возврат на неё ставит стиль по тому месту, где список стоит сейчас.
// Как только шапка идёт под строку состояния, под ней проявляется подложка цвета страницы (`heroBackingOpacity`), и ни шапка, ни
// карточки листа не ложатся на часы и остров (QA 30.11.2026, D2). Пока вверху стоит карточка «Не удалось обновить уведомления»,
// строка состояния стоит на её фоне, а не на фото: значки цвета темы, подложки нет.
import { setStatusBarStyle } from "expo-status-bar";
import { useCallback, useEffect, useRef, useState } from "react";
import { Animated } from "react-native";

import { HERO_TOP_GAP } from "@/features/home/sheet";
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
 * Подложка под строкой состояния и цвет значков идут от одной величины: сколько шапка уже зашла под строку состояния. Первым под
 * неё входит ряд логотипа и колокольчика (он стоит на `HERO_TOP_GAP` ниже строки), за ним заголовок, обратный отсчёт, пилюля шага
 * и лист. Пока подложки нет, всё это идёт под часами и значками, и текст ложится на «9:41» (QA 30.11.2026, D2; снимки симулятора
 * 01.12.2026). Поэтому подложка проявляется на первых же пунктах прокрутки: от `HERO_TOP_GAP` (ряд логотипа коснулся строки) до
 * половины высоты строки состояния (ряд ушёл за значки). У верха прокрутки подложки нет, фото шапки идёт до самого верха.
 */
function backingProgress(scrollY: number, insetTop: number): number {
  return Math.min(1, Math.max(0, (scrollY - HERO_TOP_GAP) / Math.max(insetTop / 2, 1)));
}

/**
 * С какой доли проявления подложки значки меняют цвет на цвета темы. На фото под затемнением (`HeroTopScrim`) белые значки читаются
 * не хуже 4,5:1; подложка светлая, и чем она гуще, тем хуже белые и лучше тёмные. Равны они при проявлении около четверти: на
 * снимках верха «Главной» всех шести стран (смешение цветов в sRGB) в худшем месте худшего фото белые значки перед сменой не хуже
 * 3,5:1, а тёмные после неё не хуже 3,8:1; дальше от этой точки в любую сторону читается лучше тот цвет, что стоит.
 */
const ICONS_FLIP_AT = 0.25;

/**
 * Что под значками строки состояния. Верх окна стоит на `scrollY` пунктов от начала списка; пока подложка проявилась меньше, чем
 * на `ICONS_FLIP_AT`, под значками тёмное фото шапки, и они светлые; дальше - цвета темы.
 */
export function heroBarStyle({ scrollY, insetTop, scheme, covered = false }: Readonly<{ scrollY: number; insetTop: number; scheme: Scheme; covered?: boolean }>): BarStyle {
  // Карточка сверху (`covered`) закрыла и фото: под значками её фон цвета страницы.
  if (covered) return themeBarStyle(scheme);
  return backingProgress(scrollY, insetTop) >= ICONS_FLIP_AT ? themeBarStyle(scheme) : "light";
}

/**
 * Непрозрачность подложки цвета страницы под строкой состояния (QA 30.11.2026, D2): 0 у верха прокрутки (фото во всю ширину) и на
 * «резинке» вниз; растёт вместе с прокруткой, пока ряд логотипа и колокольчика уходит за значки; 1, когда он ушёл. С «Уменьшить
 * движение» (`stepped`) подложка появляется сразу, в тот же миг, когда значки меняют цвет. Карточка сверху (`covered`) строку
 * состояния уже закрыла: подложки нет.
 */
export function heroBackingOpacity({ scrollY, insetTop, covered = false, stepped = false }: Readonly<{ scrollY: number; insetTop: number; covered?: boolean; stepped?: boolean }>): number {
  if (covered || insetTop <= 0) return 0;
  const progress = backingProgress(scrollY, insetTop);
  return stepped ? (progress >= ICONS_FLIP_AT ? 1 : 0) : progress;
}

/**
 * Стиль строки состояния и подложка по прокрутке «Главной». Экран отдаёт сюда положение прокрутки (`onScrollY` списка). Строку
 * трогаем только при смене стиля и только пока вкладка в фокусе: события прокрутки идут каждые 16 мс, а инерция прокрутки может
 * договорить и после ухода на другую вкладку.
 */
export function useHeroStatusBar({ scheme, insetTop, covered = false }: Readonly<{ scheme: Scheme; insetTop: number; /** Сверху стоит карточка: строка состояния на её фоне, а не на фото. */ covered?: boolean }>) {
  const scrollY = useRef(0);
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
    const opacity = heroBackingOpacity({ scrollY: scrollY.current, insetTop, covered, stepped });
    if (opacity !== backingNow.current) {
      backingNow.current = opacity;
      backing.setValue(opacity);
    }
    const next = heroBarStyle({ scrollY: scrollY.current, insetTop, scheme, covered });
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
  return { onScrollY, backing };
}
