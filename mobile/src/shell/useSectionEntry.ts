// Что экран раздела знает о своём месте в навигации: он первый в стеке раздела (или сам вкладка) и откуда раздел открыли. Читается
// из состояния ЭТОГО кадра (`useNavigationState`) и из параметров своего маршрута, а не вызовом `navigation.getState()` в теле
// хука (устаревшее чтение и компилятор React: `features/inbox/useInboxBack.ts`). Отдельным модулем: тесты экранов без навигатора
// подменяют его (`jest.setup.ts`), а настоящий проверен на настоящем expo-router (`src/__tests__/section-back-routes.test.tsx`).
import { useLocalSearchParams } from "expo-router";
import { useNavigationState } from "expo-router/react-navigation";

import { fromHome } from "@/shell/sections";

export type SectionEntry = Readonly<{
  /** Экран - вход в раздел: первый в его стеке (у экрана вкладки стека нет) или начавший заход с «Главной». С него «Назад» уходит из раздела. */
  entry: boolean;
  /** Метка `from` маршрута экрана. */
  from: string | undefined;
}>;

export function useSectionEntry(): SectionEntry {
  const params = useLocalSearchParams<{ from?: string }>();
  const from = typeof params.from === "string" ? params.from : undefined;
  // Экран в стеке раздела - вход, пока под ним ничего нет; экран вкладки (оплата, анкета, профиль) - сам вход.
  const first = useNavigationState((state) => state.type !== "stack" || state.index === 0);
  return { entry: first || fromHome({ from }), from };
}
