// Отдельным модулем, как `lib/focus.ts`: тесты экранов подменяют его (jest.setup.ts), потому что контекста навигации у экрана без
// навигатора нет.
import { useNavigation } from "expo-router";
import { useCallback } from "react";

/**
 * Стиль значков строки состояния для экранов вкладок кабинета (новый вид, 30.11.2026). На iPhone значки ведёт стиль экрана навигатора
 * (react-native-screens: корневой стек задаёт `statusBarStyle` экрану «(app)», а у вкладок своего нет), и вызов `setStatusBarStyle`
 * там может ничего не менять. Поэтому стиль ставится экрану «(app)» корневого стека - родителю навигатора вкладок.
 */
export function useCabinetStatusBarOption(): (style: "light" | "dark") => void {
  const navigation = useNavigation();
  return useCallback(
    (style: "light" | "dark") => {
      const parent = navigation.getParent?.() as { setOptions?: (options: { statusBarStyle: "light" | "dark" }) => void } | undefined;
      parent?.setOptions?.({ statusBarStyle: style });
    },
    [navigation],
  );
}
