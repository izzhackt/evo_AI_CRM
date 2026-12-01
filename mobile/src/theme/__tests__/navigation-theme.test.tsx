// Тема навигатора из токенов приложения (QA 30.11.2026, D1): серый `rgb(242, 242, 242)` expo-router по умолчанию красил безопасную
// зону над содержимым в любой теме, и в тёмной над страницей вставала светлая полоса. Теперь фон навигатора - фон страницы той же темы.
import { render, screen } from "@testing-library/react-native";
import { DefaultTheme, useTheme as useNavigationTheme } from "expo-router";
import { Text } from "react-native";

import { navigationTheme } from "@/theme/navigation-theme";
import { ThemeProvider, tokensFor } from "@/theme/ThemeProvider";

// В остальных тестах обёртка корневого макета подменена (jest.setup.ts); здесь нужна настоящая.
const { NavigationThemeProvider } = jest.requireActual<typeof import("@/theme/NavigationThemeProvider")>("@/theme/NavigationThemeProvider");

describe("тема навигатора", () => {
  it("фон навигатора - фон страницы своей темы, а не серый по умолчанию", () => {
    for (const scheme of ["light", "dark"] as const) {
      const tokens = tokensFor(scheme);
      const theme = navigationTheme(scheme, tokens);
      expect(theme.colors.background).toBe(tokens.bg);
      expect(theme.colors.background).not.toBe(DefaultTheme.colors.background);
      expect(theme.colors).toMatchObject({ card: tokens.surface, text: tokens.text, border: tokens.line, primary: tokens.accent, notification: tokens.accent });
      expect(theme.dark).toBe(scheme === "dark");
      expect(theme.fonts).toBe(DefaultTheme.fonts);
    }
  });

  it("настоящий провайдер отдаёт навигаторам цвета выбранной темы и меняет их вместе с ней", async () => {
    function Probe() {
      return <Text testID="background">{String(useNavigationTheme().colors.background)}</Text>;
    }
    for (const [choice, scheme] of [["light", "light"], ["dark", "dark"]] as const) {
      await render(
        <ThemeProvider initial={choice}>
          <NavigationThemeProvider>
            <Probe />
          </NavigationThemeProvider>
        </ThemeProvider>,
      );
      expect(screen.getByTestId("background")).toHaveTextContent(tokensFor(scheme).bg);
      await screen.unmount();
    }
  });
});
