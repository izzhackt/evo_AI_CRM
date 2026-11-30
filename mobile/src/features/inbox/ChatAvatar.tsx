// Круглые аватары бесед (новый вид 30.11.2026): «Команда EVO» - красный круг с «EVO», «Что нового» - колокольчик на мягкой
// подложке, Эви - тёмный круг с искрами. Это рисунок: читалка слышит имя беседы из строки, а не аватар.
import { Bell, Sparkles } from "lucide-react-native";
import { View } from "react-native";

import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { Text } from "@/ui/Text";

export type ChatAvatarKind = "team" | "updates" | "evi";

export function ChatAvatar({ kind, size }: { kind: ChatAvatarKind; size: number }) {
  const { tokens } = useTheme();
  const background = kind === "team" ? tokens.accent : kind === "updates" ? tokens.accentSoft : tokens.text;
  const icon = Math.round(size * 0.44);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: background, alignItems: "center", justifyContent: "center" }}
    >
      {kind === "team" ? (
        // Надпись - часть знака: крупный шрифт системы не должен выталкивать её за круг.
        <Text tone="onAccent" maxFontSizeMultiplier={1} style={{ fontFamily: sansFont("bold"), fontSize: Math.round(size * 0.28), lineHeight: Math.round(size * 0.36) }}>
          EVO
        </Text>
      ) : kind === "updates" ? (
        <Bell size={icon} strokeWidth={1.75} color={tokens.accent} />
      ) : (
        <Sparkles size={icon} strokeWidth={1.75} color={tokens.surface} />
      )}
    </View>
  );
}
