import type { LucideIcon } from "lucide-react-native";
import { ActivityIndicator, Pressable, StyleSheet, type StyleProp, type ViewStyle } from "react-native";

import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { Text } from "@/ui/Text";

type Props = {
  label: string;
  onPress: () => void;
  variant?: "primary" | "ghost" | "danger" | "dangerSolid";
  /** Значок lucide перед подписью, цветом подписи (как svg в `.pt-btn` веба). Пока `busy`, вместо значка и подписи индикатор. */
  icon?: LucideIcon;
  busy?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  accessibilityLabel?: string;
};

/** `.pt-btn` / `.pt-btn-ghost`: высота 44, радиус 8, вес 600; значок 16 с линией 1.6 через 6 от подписи (как svg `.pt-doc-pick`). */
export function Button({ label, onPress, variant = "primary", icon: Icon, busy = false, disabled = false, style, testID, accessibilityLabel }: Props) {
  const { tokens } = useTheme();
  const primary = variant === "primary";
  const solid = primary || variant === "dangerSolid";
  const danger = variant === "danger" || variant === "dangerSolid";
  const tone = solid ? "onAccent" : variant === "danger" ? "error" : "text";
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
        styles.base,
        Icon ? styles.row : null,
        {
          borderRadius: tokens.radiusControl,
          backgroundColor: primary ? tokens.accent : variant === "dangerSolid" ? tokens.error : tokens.surface,
          borderColor: primary ? tokens.accent : danger ? tokens.error : tokens.line,
          opacity: inactive ? 0.6 : 1,
          transform: [{ scale: pressed ? tokens.pressScale : 1 }],
        },
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={solid ? tokens.onAccent : tokens.text} />
      ) : (
        <>
          {Icon ? <Icon size={16} strokeWidth={1.6} color={tokens[tone]} /> : null}
          <Text variant="body" tone={tone} style={Icon ? [styles.label, styles.shrink] : styles.label}>
            {label}
          </Text>
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { minHeight: 44, paddingHorizontal: 16, alignItems: "center", justifyContent: "center", borderWidth: 1 },
  label: { fontFamily: sansFont("semibold"), textAlign: "center" },
  // Значок и подпись в ряд; подпись при крупном шрифте переносится, а не вылезает из кнопки.
  row: { flexDirection: "row", gap: 6 },
  shrink: { flexShrink: 1 },
});
