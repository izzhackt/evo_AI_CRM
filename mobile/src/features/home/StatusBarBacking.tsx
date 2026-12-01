// Подложка под строкой состояния «Главной» (QA 30.11.2026, D2): шапка с фото идёт от самого верха экрана, а при прокрутке шапка и
// карточки листа заходят под часы и остров. Как только шапка идёт под строку состояния, здесь проявляется полоса цвета страницы
// высотой с безопасную зону сверху; у верха прокрутки она прозрачна, и фото остаётся во всю ширину и до самого верха. Непрозрачность
// ведёт прокрутка (`useHeroStatusBar`: `heroBackingOpacity`), при «Уменьшить движение» она включается сразу. Полоса стоит всегда
// (вид не вставляется и не убирается), поверх списка и не ловит нажатий.
import { Animated } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";

export function StatusBarBacking({ opacity, height }: { opacity: Animated.Value; height: number }) {
  const { tokens } = useTheme();
  return (
    <Animated.View
      testID="home-status-backing"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ position: "absolute", top: 0, left: 0, right: 0, height, backgroundColor: tokens.bg, opacity }}
    />
  );
}
