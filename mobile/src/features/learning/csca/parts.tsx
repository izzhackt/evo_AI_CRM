// Части нового вида раздела CSCA («Живой EVO», 01.12.2026) поверх общих частей «Учёбы» (`features/hub`: карточка, заголовок
// секции, строки, полоса): линия между строками без значка, серая пилюля-кнопка для действия внутри строки (вид `Pill`
// «Учёбы», но нажимается сама) и размер кнопок `ui/Button` в размер кнопок «Учёбы». Только оформление по токенам темы.
import type { LucideIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

/** Поле карточки. */
export const CARD_PAD = 16;

/** Скругление блоков внутри карточки (вариант ответа, вердикт, решение): как у блока плана карточки CSCA в «Учёбе». */
export const INNER_RADIUS = 14;

/** Кнопка `ui/Button` в карточках CSCA - в размер кнопок «Учёбы» (`hub/controls`: высота 50, радиус 14). */
export const CSCA_BUTTON = { minHeight: 50, borderRadius: INNER_RADIUS } as const;

/** Волосяная линия между строками карточки без значка: от поля карточки до правого края (`inset={0}` - во всю ширину). */
export function Divider({ inset = CARD_PAD }: { inset?: number }) {
  const { tokens } = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: tokens.line, marginLeft: inset }} />;
}

/**
 * Действие внутри строки («Начать», «Готовлюсь к этой», «Следующий шаг»): серая пилюля, как `Pill` «Учёбы», но нажимается
 * сама, поэтому высотой с цель нажатия 44 pt. Пока действие недоступно, подпись приглушена сплошным цветом (без прозрачности).
 * `children` - своё содержимое вместо подписи (кнопка урока: вид и минуты). Стоит по своей ширине у левого края (`style` меняет).
 * `onGrey` - пилюля лежит на сером блоке (решение задания), поэтому она белая, а не серая.
 */
export function PillButton({
  label,
  onPress,
  icon: Icon,
  disabled = false,
  busy = false,
  accessibilityLabel,
  testID,
  style,
  onGrey = false,
  children,
}: {
  label?: string;
  onPress: () => void;
  icon?: LucideIcon;
  disabled?: boolean;
  busy?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  onGrey?: boolean;
  children?: ReactNode;
}) {
  const { tokens } = useTheme();
  const inactive = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: inactive, busy }}
      disabled={inactive}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        {
          alignSelf: "flex-start",
          // Не шире строки: при крупном шрифте на экране 320 pt подпись переносится внутри пилюли, а не вылезает за карточку.
          maxWidth: "100%",
          minHeight: MIN_TARGET,
          paddingHorizontal: 16,
          paddingVertical: 6,
          borderRadius: tokens.radiusChip,
          backgroundColor: onGrey ? tokens.surface : tokens.bg,
          flexDirection: "row",
          flexWrap: "wrap",
          // Без alignContent строки переноса прижимаются к верху пилюли с minHeight: текст выглядел приподнятым.
          alignContent: "center",
          alignItems: "center",
          columnGap: 6,
          transform: [{ scale: pressed ? tokens.pressScale : 1 }],
        },
        style,
      ]}
    >
      {Icon ? <Icon size={16} strokeWidth={1.8} color={inactive ? tokens.text2 : tokens.text} /> : null}
      {children ?? (
        <Text variant="secondary" tone={inactive ? "text2" : "text"} style={{ fontFamily: sansFont("semibold"), fontSize: 14, lineHeight: 18, flexShrink: 1 }}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}
