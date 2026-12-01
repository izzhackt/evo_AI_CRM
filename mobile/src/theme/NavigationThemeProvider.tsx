import { ThemeProvider } from "expo-router";
import { useMemo, type ReactNode } from "react";

import { navigationTheme } from "@/theme/navigation-theme";
import { useTheme } from "@/theme/ThemeProvider";

/** Выбор темы студента доходит до самого навигатора: его фон - фон страницы, а не серый по умолчанию (`navigation-theme.ts`). */
export function NavigationThemeProvider({ children }: { children: ReactNode }) {
  const { scheme, tokens } = useTheme();
  const value = useMemo(() => navigationTheme(scheme, tokens), [scheme, tokens]);
  return <ThemeProvider value={value}>{children}</ThemeProvider>;
}
