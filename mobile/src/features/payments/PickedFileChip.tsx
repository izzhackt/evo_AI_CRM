// Выбранный файл чека (веб: `.pt-pay-picked`, `.pt-pay-clear`), новый вид: серая плашка высотой 44 со значком (картинка или
// документ), именем в одну строку (длинное сокращается в середине, расширение видно) и «Убрать файл» справа.
import { X } from "lucide-react-native";
import { Pressable, View } from "react-native";

import { CONTROL_RADIUS, FileIcon } from "@/features/payments/parts";
import { useLang } from "@/i18n/LangProvider";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

export function PickedFileChip({ name, onClear, disabled = false, testID }: { name: string; onClear: () => void; disabled?: boolean; testID: string }) {
  const { t } = useLang();
  const { tokens } = useTheme();
  const strings = t("admission");
  return (
    <View style={{ minHeight: MIN_TARGET, maxWidth: "100%", alignSelf: "flex-start", flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 12, borderRadius: CONTROL_RADIUS, backgroundColor: tokens.bg }}>
      <FileIcon name={name} />
      <Text variant="secondary" numberOfLines={1} ellipsizeMode="middle" style={{ flexShrink: 1, fontFamily: sansFont("medium") }} testID={`${testID}-name`}>
        {name}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={strings.receiptClearFile}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onClear}
        testID={`${testID}-clear`}
        style={{ width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center", opacity: disabled ? 0.6 : 1 }}
      >
        <X size={16} strokeWidth={1.75} color={tokens.text2} />
      </Pressable>
    </View>
  );
}
