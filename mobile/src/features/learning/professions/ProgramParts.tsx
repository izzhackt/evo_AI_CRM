// Части карточки программы в «Где учиться в EVO» (новый вид, 01.12.2026): факты «Страна / Стоимость в год / Ближайший набор» на серой
// подложке и кнопка избранного. Только оформление по токенам темы: значения и действие передаёт карточка.
import { Heart } from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { font } from "@/features/hub/parts";
import { useLang } from "@/i18n/LangProvider";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { Money } from "@/ui/Money";
import { Pop } from "@/ui/motion";
import { Text } from "@/ui/Text";

/** Подпись, значение и признак суммы (сумма пишется моноширинным, как все суммы приложения: `ui/Money.tsx`). */
export type ProgramFact = readonly [label: string, value: string, money: boolean];

/** Факты на серой подложке: подпись слева, значение справа, а не влезает - строкой ниже. Читалка слышит «подпись: значение». */
export function ProgramFacts({ facts }: { facts: readonly ProgramFact[] }) {
  const { tokens } = useTheme();
  return (
    <View style={{ gap: 8, padding: 12, borderRadius: 14, backgroundColor: tokens.bg }}>
      {facts.map(([label, value, money]) => (
        <View key={label} accessible accessibilityLabel={`${label}: ${value}`} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: 12, rowGap: 2 }}>
          <Text variant="secondary" tone="text2" style={font.sub}>
            {label}
          </Text>
          {/* «Нет данных» - обычный текст, а не моноширинный. */}
          {money ? (
            <Money weight="medium">{value}</Money>
          ) : (
            <Text variant="secondary" style={{ fontFamily: sansFont("semibold") }}>
              {value}
            </Text>
          )}
        </View>
      ))}
    </View>
  );
}

/**
 * Кнопка избранного: вторая кнопка карточки (поверхность, линия, радиус 14), сердечко красное и залитое, когда вуз в избранном.
 * Добавление нажатием - отклик сердечка, как у сердечка карточки вуза (`Pop`); состояние, пришедшее с сервера, не играет.
 */
export function FavoriteButton({ favored, name, onToggle, testID }: { favored: boolean; name: string; onToggle: () => void; testID: string }) {
  const { t } = useLang();
  const { tokens } = useTheme();
  const p = t("professions");
  const [pops, setPops] = useState(0);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: favored }}
      accessibilityLabel={`${favored ? p.favoriteRemove : p.favoriteAdd} — ${name}`}
      onPress={() => {
        if (!favored) setPops((count) => count + 1);
        onToggle();
      }}
      testID={testID}
      style={({ pressed }) => ({
        minHeight: 48,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        paddingHorizontal: 14,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: tokens.line,
        backgroundColor: tokens.surface,
        transform: [{ scale: pressed ? tokens.pressScale : 1 }],
      })}
    >
      <Pop trigger={pops}>
        <Heart size={18} strokeWidth={1.8} color={favored ? tokens.accent : tokens.text} fill={favored ? tokens.accent : "none"} />
      </Pop>
      {/* Слова видны, а читалка слышит подпись кнопки: действие и название вуза. */}
      <Text variant="secondary" style={{ fontFamily: sansFont("semibold"), flexShrink: 1 }}>
        {favored ? p.favoriteAdded : p.favoriteAdd}
      </Text>
    </Pressable>
  );
}
