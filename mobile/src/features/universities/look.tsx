// Мелкие части нового вида («Живой EVO», 30.11.2026) для экранов «Университетов»: размер кнопок как у `hub/controls` (высота 50,
// радиус 14), отступы списков каталога и серый кружок числа у заголовка группы (как у `SectionHeading`). Цвета - только токены темы.
import { View } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";
import { Text } from "@/ui/Text";

/** Кнопка `ui/Button` в новом виде: высота и скругление главной и второй кнопок `hub/controls`. */
export const ACTION_BUTTON = { minHeight: 50, borderRadius: 14 } as const;

/**
 * Списки каталога: между карточками, над заголовком раздела и от заголовка до первой карточки. Заголовок группы «Списком» -
 * кнопка с целью 44 выше строки текста, поэтому под ним отступ меньше (`AFTER_GROUP_HEADING`): на глаз выходит тот же.
 */
export const CARD_GAP = 16;
export const HEADING_SPACE = 16;
export const AFTER_HEADING = 10;
export const AFTER_GROUP_HEADING = 6;

/** Скругление серого блока внутри белой карточки (факт города, план CSCA на «Учёбе»). */
export const INSET_RADIUS = 14;

/** Число у заголовка группы: серый кружок, как у `SectionHeading`. Декоративное: число читалка слышит в подписи заголовка. */
export function CountBadge({ count }: { count: number }) {
  const { tokens } = useTheme();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ minWidth: 24, minHeight: 24, paddingHorizontal: 7, borderRadius: tokens.radiusChip, backgroundColor: tokens.line, alignItems: "center", justifyContent: "center" }}
    >
      <Text variant="caption" tone="text2" bold style={{ fontVariant: ["tabular-nums"] }}>
        {count}
      </Text>
    </View>
  );
}
