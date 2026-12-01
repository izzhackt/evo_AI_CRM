// Тонкие полосы доли (веб: `.cs-meter` и `.cs-pace`) в виде полосы прогресса «Учёбы» (`hub/parts` ProgressLine: 8 pt, радиус 4,
// заливка цветом текста). Для читалки скрыты: то же сказано словами рядом.
import { View } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";

const clamp01 = (ratio: number) => Math.min(1, Math.max(0, Number.isFinite(ratio) ? ratio : 0));

const HEIGHT = 8;
const RADIUS = 4;

/** Доля от нуля до единицы. */
export function Meter({ ratio, testID }: { ratio: number; testID?: string }) {
  const { tokens } = useTheme();
  return (
    <View testID={testID} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ height: HEIGHT, borderRadius: RADIUS, backgroundColor: tokens.line, overflow: "hidden" }}>
      <View style={{ width: `${Math.round(clamp01(ratio) * 100)}%`, height: HEIGHT, borderRadius: RADIUS, backgroundColor: tokens.text }} />
    </View>
  );
}

/** Темп: заполнение и метка ориентира экзамена посередине полосы (правее метки медленнее ориентира). Метка нейтральная: это ориентир, а не ошибка. */
export function PaceMeter({ ratio, testID }: { ratio: number; testID?: string }) {
  const { tokens } = useTheme();
  return (
    <View testID={testID} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ height: HEIGHT, borderRadius: RADIUS, backgroundColor: tokens.line }}>
      <View style={{ width: `${Math.round(clamp01(ratio) * 100)}%`, height: HEIGHT, borderRadius: RADIUS, backgroundColor: tokens.text }} />
      <View style={{ position: "absolute", top: -4, bottom: -4, left: "50%", width: 2, borderRadius: 1, backgroundColor: tokens.text2 }} />
    </View>
  );
}
