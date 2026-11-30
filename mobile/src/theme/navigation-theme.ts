// Тема навигатора (expo-router) из токенов приложения. По умолчанию expo-router красит всё, что навигатор рисует сам, светло-серым
// `rgb(242, 242, 242)` (`DefaultTheme.colors.background`) в любой теме приложения: фон сцены вкладок, подложку под сценами при смене
// вкладки, фон экранов стека. В светлой теме он почти неотличим от фона страницы (`#f3f4f6`), поэтому незаметен; в тёмной теме
// безопасная зона над содержимым (у экранов вкладок там отступ без своего фона) становилась светлой полосой, на которой белые часы
// пропадали (QA 30.11.2026, D1). Цвета берутся из тех же токенов, что рисуют страницы, и меняются вместе с темой.
import { DefaultTheme, type Theme } from "expo-router";

import type { Scheme, Tokens } from "@/theme/ThemeProvider";

export function navigationTheme(scheme: Scheme, tokens: Tokens): Theme {
  return {
    dark: scheme === "dark",
    colors: {
      primary: tokens.accent,
      background: tokens.bg,
      card: tokens.surface,
      text: tokens.text,
      border: tokens.line,
      notification: tokens.accent,
    },
    fonts: DefaultTheme.fonts,
  };
}
