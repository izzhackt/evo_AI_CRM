// Части нового вида приложения («Живой EVO», 30.11.2026) для «Тестов» и теста на время CSCA: форма кнопок, значок теста, группа
// строк в одной карточке через волосяную линию и полоса доли. Только оформление по токенам темы: строк и данных здесь нет, их
// передаёт экран. Карточка, заголовки секций и строки-переходы - общие части `features/hub`.
import { Compass, ListChecks, SpellCheck, type LucideIcon } from "lucide-react-native";
import { Children, Fragment, isValidElement, type ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { HubCard } from "@/features/hub/parts";
import { useTheme } from "@/theme/ThemeProvider";
import { GrowX } from "@/ui/motion";

/** Форма кнопок нового вида (`hub/controls`: высота 50, радиус 14) для `ui/Button`: у него остаются `busy`, `disabled` и подпись читалки. */
export const BUTTON_SHAPE = { minHeight: 50, borderRadius: 14 } as const;

/** Значок теста, как у строк тестов на «Учёбе»: английский - проверка написания, интересы ORVIS - компас, незнакомый - список. */
const TEST_ICON: Readonly<Record<string, LucideIcon>> = { english36: SpellCheck, orvis92: Compass };

export function testIcon(key: string): LucideIcon {
  return TEST_ICON[key] ?? ListChecks;
}

/** Волосяная линия между строками без значка: от поля карточки. */
export function Hairline({ inset = 16 }: { inset?: number }) {
  const { tokens } = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: tokens.line, marginLeft: inset }} />;
}

/** Строки одной карточкой через волосяную линию (как группы «Профиля»); пустые места (`null`) пропускаются, без строк карточки нет. */
export function RowGroup({ children, testID, style }: { children: ReactNode; testID?: string; style?: StyleProp<ViewStyle> }) {
  const rows = Children.toArray(children);
  if (rows.length === 0) return null;
  return (
    <HubCard testID={testID} style={[{ overflow: "hidden" }, style]}>
      {rows.map((row, i) => (
        <Fragment key={isValidElement(row) && row.key !== null ? row.key : i}>
          {i > 0 ? <Hairline /> : null}
          {row}
        </Fragment>
      ))}
    </HubCard>
  );
}

/**
 * Полоса доли (верные в теме, средний ответ по шкале): 8 pt, радиус 4, заливка цветом текста, как `ProgressLine` нового вида, и так же
 * один раз вырастает слева направо (при «Уменьшить движение» стоит сразу). С `label` читалка слышит одну готовую подпись; без неё
 * полоса скрыта от читалки: число стоит в строке рядом.
 */
export function ShareBar({ share, label, fillTestID }: { share: number; label?: string; fillTestID?: string }) {
  const { tokens } = useTheme();
  const ratio = Math.min(1, Math.max(0, Number.isFinite(share) ? share : 0));
  const named = label !== undefined;
  return (
    <View
      accessible={named}
      accessibilityLabel={label}
      accessibilityElementsHidden={!named}
      importantForAccessibility={named ? "auto" : "no-hide-descendants"}
      style={{ height: 8, borderRadius: 4, backgroundColor: tokens.line, overflow: "hidden" }}
    >
      <GrowX style={{ flex: 1 }} delay={0}>
        <View testID={fillTestID} style={{ height: 8, width: `${Math.round(ratio * 100)}%`, borderRadius: 4, backgroundColor: tokens.text }} />
      </GrowX>
    </View>
  );
}
