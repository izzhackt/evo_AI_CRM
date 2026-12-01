// Кнопки «Оплаты» в новом виде (01.12.2026): одна форма - высота 44, скругление 14, значок перед подписью, спокойная подложка
// без красного (красная только главная «Сохранить»):
//  - «add»: «Добавить платёж» у заголовка «Платежи» - белая на сером фоне страницы, значок «+»;
//  - «attach»: «Приложить чек» в строке платежа - серая на белой карточке, скрепка;
//  - «replace»: «Заменить» у отклонённого чека - серая, стрелка по кругу.
// Цель нажатия 44 pt у всех. `expanded` - у кнопки, которая раскрывает форму (читалка скажет «свёрнуто/развёрнуто»).
import { Paperclip, Plus, RefreshCw, type LucideIcon } from "lucide-react-native";
import { Pressable, View } from "react-native";

import { CONTROL_RADIUS } from "@/features/payments/parts";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

export type SlotLook = "add" | "attach" | "replace";

const ICON: Readonly<Record<SlotLook, LucideIcon>> = { add: Plus, attach: Paperclip, replace: RefreshCw };

export function SlotButton({
  label,
  look,
  onPress,
  disabled = false,
  expanded,
  accessibilityLabel,
  testID,
}: {
  label: string;
  look: SlotLook;
  onPress: () => void;
  disabled?: boolean;
  expanded?: boolean;
  /** Полное имя для читалки (с датой и суммой строки); без него читается `label`. */
  accessibilityLabel?: string;
  testID?: string;
}) {
  const { tokens, scheme } = useTheme();
  const Icon = ICON[look];
  // У заголовка кнопка лежит на сером фоне страницы - белая (тень только в светлой теме, как у карточек); в строке - серая на белом.
  const onPage = look === "add";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled, ...(expanded === undefined ? {} : { expanded }) }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => ({
        minHeight: MIN_TARGET,
        maxWidth: "100%",
        alignSelf: "flex-start",
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 14,
        borderRadius: CONTROL_RADIUS,
        backgroundColor: onPage ? tokens.surface : tokens.bg,
        boxShadow: onPage && scheme === "light" ? tokens.shadowCard : undefined,
        opacity: disabled ? 0.6 : 1,
        transform: [{ scale: pressed ? tokens.pressScale : 1 }],
      })}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon size={16} strokeWidth={1.8} color={tokens.text} />
      </View>
      <Text variant="secondary" style={{ flexShrink: 1, fontFamily: sansFont("semibold") }}>
        {label}
      </Text>
    </Pressable>
  );
}
