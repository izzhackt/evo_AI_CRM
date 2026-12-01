// Кнопки и чипы нового вида приложения («Живой EVO», 30.11.2026) для «Учёбы» и «Английского»: одна красная главная кнопка, вторая
// с линией и значком, пилюля действия в строке, чип состояния и строка «‹ Раздел». Только оформление по токенам темы.
import { ChevronLeft, type LucideIcon } from "lucide-react-native";
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { font } from "@/features/hub/parts";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

/** Высота главной кнопки макета (48-52). */
const BUTTON_HEIGHT = 50;

/** Главная кнопка макета: одна красная на экран, радиус 14, высота 50, белая подпись. */
export function PrimaryButton({ label, onPress, testID, accessibilityLabel, style }: { label: string; onPress: () => void; testID?: string; accessibilityLabel?: string; style?: StyleProp<ViewStyle> }) {
  const { tokens } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [{ minHeight: BUTTON_HEIGHT, paddingHorizontal: 16, borderRadius: 14, backgroundColor: tokens.accent, alignItems: "center", justifyContent: "center", transform: [{ scale: pressed ? tokens.pressScale : 1 }] }, style]}
    >
      <Text variant="body" tone="onAccent" style={{ fontFamily: sansFont("semibold"), textAlign: "center" }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Вторая кнопка рядом с главной: поверхность, линия, значок перед подписью. */
export function SecondaryButton({ label, icon: Icon, onPress, testID, style }: { label: string; icon: LucideIcon; onPress: () => void; testID?: string; style?: StyleProp<ViewStyle> }) {
  const { tokens } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [{ minHeight: BUTTON_HEIGHT, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, borderColor: tokens.line, backgroundColor: tokens.surface, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, transform: [{ scale: pressed ? tokens.pressScale : 1 }] }, style]}
    >
      <Icon size={16} strokeWidth={1.8} color={tokens.text} />
      <Text variant="secondary" style={{ fontFamily: sansFont("semibold"), flexShrink: 1 }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Пилюля действия в строке (вся строка нажимается, пилюля только показывает, что произойдёт). */
export function Pill({ label }: { label: string }) {
  const { tokens } = useTheme();
  return (
    <View style={{ minHeight: 34, paddingHorizontal: 14, borderRadius: tokens.radiusChip, backgroundColor: tokens.bg, justifyContent: "center" }}>
      <Text variant="secondary" style={{ fontFamily: sansFont("semibold"), fontSize: 14, lineHeight: 18 }}>
        {label}
      </Text>
    </View>
  );
}

/** Чип состояния: «готово» - зелёное слово на зелёном оттенке, остальное нейтральное. Слово несёт смысл, цвет подкрепляет. */
export function StatusChip({ label, tone, testID }: { label: string; tone: "ok" | "neutral"; testID?: string }) {
  const { tokens } = useTheme();
  const ok = tone === "ok";
  return (
    <View testID={testID} style={{ minHeight: 22, paddingHorizontal: 8, justifyContent: "center", borderRadius: tokens.radiusChip, backgroundColor: ok ? tokens.surface : tokens.bg, overflow: "hidden" }}>
      {/* Оттенок - заливка цветом «готово» с прозрачностью под словом; сам текст сплошной (прозрачность на тексте запрещена). */}
      {ok ? <View testID={testID ? `${testID}-tint` : undefined} style={[StyleSheet.absoluteFill, { backgroundColor: tokens.ok, opacity: 0.12 }]} /> : null}
      <Text variant="tab" bold style={{ color: ok ? tokens.ok : tokens.text2 }}>
        {label}
      </Text>
    </View>
  );
}

/** Строка «‹ Раздел» над заголовком: назад к оглавлению вкладки. */
export function BackRow({ label, accessibilityLabel, onPress, testID }: { label: string; accessibilityLabel: string; onPress: () => void; testID?: string }) {
  const { tokens } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} hitSlop={4} testID={testID} style={{ alignSelf: "flex-start", minHeight: MIN_TARGET, flexDirection: "row", alignItems: "center", gap: 2, marginLeft: -6 }}>
      <ChevronLeft size={22} strokeWidth={2} color={tokens.text} />
      <Text variant="body" style={font.rowTitle}>
        {label}
      </Text>
    </Pressable>
  );
}
