// Что экран раздела знает о своём месте в навигации: он первый в стеке раздела (или сам вкладка) и откуда раздел открыли. Читается
// из состояния ЭТОГО кадра (`useNavigationState`) и из параметров своего маршрута, а не вызовом `navigation.getState()` в теле
// хука (устаревшее чтение и компилятор React: `features/inbox/useInboxBack.ts`). Отдельным модулем: тесты экранов без навигатора
// подменяют его (`jest.setup.ts`), а настоящий проверен на настоящем expo-router (`src/__tests__/section-back-routes.test.tsx`).
import { useLocalSearchParams, useRoute } from "expo-router";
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
  const { key } = useRoute();
  const from = typeof params.from === "string" ? params.from : undefined;
  // Экран в стеке раздела - вход, пока под ним ничего нет; экран вкладки (оплата, анкета, профиль) - сам вход. Первый ли он, решает
  // ключ ЕГО маршрута, а не номер открытого экрана стека (`state.index`): корень, накрытый уроком или карточкой, остаётся смонтированным
  // и на экране, пока идёт переход, и строка «‹ …» с него не должна пропасть, иначе его содержимое прыгает на её высоту (код-ревью 01.12).
  const first = useNavigationState((state) => state.type !== "stack" || state.routes[0]?.key === key);
  return { entry: first || fromHome({ from }), from };
}
