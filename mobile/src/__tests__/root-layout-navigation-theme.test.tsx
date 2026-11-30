// Корневой макет отдаёт навигатору тему приложения (код-ревью 01.12, мутация N09). Обёртка `NavigationThemeProvider` в `jest.setup.ts`
// подменена пустышкой для всех тестов, поэтому, если убрать её из `app/_layout.tsx`, тесты оставались зелёными, а в приложении
// безопасная зона над содержимым в тёмной теме снова становилась светлой полосой `rgb(242, 242, 242)` (QA 30.11.2026, D1).
// Здесь подмена снята: корневой макет настоящий, тема и язык настоящие, вместо навигатора - пустышка, которая читает ту тему, что
// навигатор получает от макета. Над макетом, как в приложении, стоит тема контейнера по умолчанию (светло-серая): без обёртки
// макета пустышка получила бы её. Всё нативное и всё чужое (шрифты, заставка, сессия) заменено пустышками, как в
// `root-layout-preferences.test.tsx`.
import { render, screen, act } from "@testing-library/react-native";
import * as MockReact from "react";
import { DefaultTheme, ThemeProvider as ContainerTheme } from "expo-router";

import RootLayout from "@/app/_layout";
import { deferredStorage } from "@/test-fixtures/deferred-storage";
import { darkTokens, lightTokens } from "@/theme/tokens.generated";

jest.mock("@/theme/NavigationThemeProvider", () => jest.requireActual("@/theme/NavigationThemeProvider"));
jest.mock("@/polyfills", () => ({}));
jest.mock("expo-font", () => ({ useFonts: () => [true] }));
jest.mock("expo-splash-screen", () => ({ preventAutoHideAsync: jest.fn(async () => true), hideAsync: jest.fn(async () => true) }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("expo-router", () => {
  const actual = jest.requireActual<typeof import("expo-router")>("expo-router");
  const { Text } = jest.requireActual<typeof import("react-native")>("react-native");
  // Навигатор expo-router красит сцены цветами темы, которую читает `useTheme()`; пустышка читает её же и выкладывает как есть.
  const Navigator = () => {
    const { dark, colors } = actual.useTheme();
    return MockReact.createElement(Text, { testID: "navigator-theme" }, JSON.stringify({ dark, colors }));
  };
  const Stack = Object.assign(Navigator, { Screen: () => null, Protected: ({ children }: { children: unknown }) => children });
  return { ...actual, Stack };
});
jest.mock("react-native-safe-area-context", () => ({ SafeAreaProvider: ({ children }: { children: unknown }) => children }));
jest.mock("@/config", () => {
  class ConfigError extends Error {}
  return { ConfigError, getConfig: () => ({}) };
});
jest.mock("@/lib/supabase", () => ({ bindAutoRefresh: () => () => undefined, getSupabase: () => ({}) }));
jest.mock("@/session/SessionProvider", () => ({
  SessionProvider: ({ children }: { children: unknown }) => children,
  useSession: () => ({ state: { kind: "signedOut", accountDeleted: false }, mustSetPassword: false, ready: true }),
}));
jest.mock("@/features/app/UpdatePrompt", () => ({ UpdatePrompt: () => null }));

describe("корневой макет: навигатор получает тему приложения, а не серую тему контейнера", () => {
  const storage = deferredStorage();

  /** Тема, которую корневой макет отдал навигатору, в выбранной студентом теме приложения. */
  async function navigatorTheme(choice: "light" | "dark") {
    await render(
      <ContainerTheme value={DefaultTheme}>
        <RootLayout />
      </ContainerTheme>,
    );
    await act(async () => storage.release({ "evo.theme": choice }));
    return JSON.parse(String(screen.getByTestId("navigator-theme").props.children)) as { dark: boolean; colors: Record<string, string> };
  }

  it.each([
    ["dark", darkTokens],
    ["light", lightTokens],
  ] as const)("тема «%s»: цвета навигатора - токены приложения, серого `rgb(242, 242, 242)` по умолчанию нет", async (choice, tokens) => {
    const theme = await navigatorTheme(choice);
    expect(theme.dark).toBe(choice === "dark");
    expect(theme.colors).toMatchObject({ background: tokens.bg, card: tokens.surface, text: tokens.text, border: tokens.line, primary: tokens.accent, notification: tokens.accent });
    expect(theme.colors.background).not.toBe(DefaultTheme.colors.background);
  });
});
