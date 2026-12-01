// Окно выбора одного значения снизу (язык и тема в «Настройках» «Профиля», новый вид 30.11.2026): заголовок и строки вариантов,
// у выбранного галочка. Нажатие на вариант выбирает его и закрывает окно; фон и «Назад» Android закрывают без выбора.
import { Check } from "lucide-react-native";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useLang } from "@/i18n/LangProvider";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

type Option<T extends string> = Readonly<{ value: T; label: string }>;

export function ChoiceSheet<T extends string>({ visible, title, value, options, onChoose, onClose, testIDPrefix }: {
  visible: boolean;
  title: string;
  value: T;
  options: readonly Option<T>[];
  onChoose: (value: T) => void;
  onClose: () => void;
  testIDPrefix: string;
}) {
  const { tokens } = useTheme();
  const { m } = useLang();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, justifyContent: "flex-end" }}>
        <Pressable accessibilityRole="button" accessibilityLabel={m("licenses.close")} onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: tokens.dialogBackdrop }]} testID={`${testIDPrefix}-sheet-close`} />
        <View testID={`${testIDPrefix}-sheet`} style={{ backgroundColor: tokens.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingTop: 8, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 8 }}>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ alignSelf: "center", width: 36, height: 5, borderRadius: 3, backgroundColor: tokens.line, marginBottom: 6 }} />
          <Text variant="title" accessibilityRole="header" style={{ fontSize: 20, lineHeight: 25, fontFamily: sansFont("bold"), marginBottom: 4 }}>
            {title}
          </Text>
          <View accessibilityRole="radiogroup">
            {options.map((option, index) => {
              const selected = option.value === value;
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  onPress={() => {
                    onChoose(option.value);
                    onClose();
                  }}
                  testID={`${testIDPrefix}-${option.value}`}
                  style={({ pressed }) => ({ minHeight: Math.max(MIN_TARGET, 52), flexDirection: "row", alignItems: "center", gap: 12, borderTopWidth: index === 0 ? 0 : 1, borderTopColor: tokens.line, opacity: pressed ? 0.6 : 1 })}
                >
                  <Text variant="body" style={{ flex: 1, fontFamily: sansFont(selected ? "semibold" : "regular"), fontSize: 16, lineHeight: 21 }}>
                    {option.label}
                  </Text>
                  {selected ? <Check size={20} strokeWidth={2.25} color={tokens.text} /> : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>
    </Modal>
  );
}
