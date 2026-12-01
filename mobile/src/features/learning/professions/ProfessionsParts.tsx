// Части нового вида «Профессий» (вид «Живой EVO», 01.12.2026): карточка с фото, метки интересов, список с точками, поле поиска,
// чипы фильтра, «?» у заголовка и заголовок группы с числом. Только оформление по токенам темы: строки и данные передаёт экран.
import { Search } from "lucide-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";

import { StatusChip } from "@/features/hub/controls";
import { CARD_RADIUS, SectionHeading } from "@/features/hub/parts";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { MIN_TARGET } from "@/ui/CardParts";
import { PressableScale } from "@/ui/motion";
import { Text } from "@/ui/Text";

/**
 * Карточка-переход с фото сверху: белая, радиус 20, мягкая тень в светлой теме, без рамки. Тень несёт внешний блок, углы фото режет
 * внутренний (`overflow: hidden`): на одном блоке iOS обрезал бы тень (как плитки «Английского»). Вся карточка - одна кнопка.
 */
export function PhotoCard({ label, onPress, testID, children }: { label: string; onPress: () => void; testID: string; children: ReactNode }) {
  const { tokens, scheme } = useTheme();
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={label} onPress={onPress} testID={testID}>
      <View testID={`${testID}-card`} style={{ borderRadius: CARD_RADIUS, backgroundColor: tokens.surface, boxShadow: scheme === "dark" ? undefined : tokens.shadowCard }}>
        <View style={{ borderRadius: CARD_RADIUS, overflow: "hidden" }}>{children}</View>
      </View>
    </PressableScale>
  );
}

/** Интересы профессии серыми метками (тот же чип, что у состояния урока): слово, без своего цвета. */
export function ScaleTags({ labels }: { labels: readonly string[] }) {
  if (labels.length === 0) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {labels.map((label) => (
        <StatusChip key={label} label={label} tone="neutral" />
      ))}
    </View>
  );
}

/** Пункты списка с точкой («• Математика»): предметы, навыки, «что интересно», направления. */
export function BulletList({ items, testID }: { items: readonly string[]; testID?: string }) {
  return (
    <View style={{ gap: 8 }} testID={testID}>
      {items.map((item, index) => (
        <Text key={index} variant="body">
          • {item}
        </Text>
      ))}
    </View>
  );
}

/**
 * Поиск: белое поле со значком лупы, подпись - внутри поля и для читалки (видимой строки над полем нет). Граница волосяная, в фокусе -
 * цвета текста. На iOS крестик очистки системный (`clearButtonMode`): своей строки для него не нужно.
 */
export function SearchField({ label, value, onChangeText, testID }: { label: string; value: string; onChangeText: (text: string) => void; testID: string }) {
  const { tokens } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View testID={`${testID}-field`} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingLeft: 14, paddingRight: 8, borderRadius: 14, borderWidth: 1, borderColor: focused ? tokens.text : tokens.line, backgroundColor: tokens.surface }}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Search size={18} strokeWidth={1.9} color={tokens.text2} />
      </View>
      <TextInput
        accessibilityLabel={label}
        placeholder={label}
        placeholderTextColor={tokens.text2}
        value={value}
        onChangeText={onChangeText}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        clearButtonMode="while-editing"
        testID={testID}
        style={{ flex: 1, minHeight: MIN_TARGET, fontFamily: sansFont(), fontSize: tokens.sizeBody, color: tokens.text }}
      />
    </View>
  );
}

export type FilterOption<T extends string> = Readonly<{ id: T | null; label: string }>;

/**
 * Чипы фильтра одной прокручиваемой строкой от края до края экрана (как вкладки списка «Главной»): цель нажатия 44, сам чип 36.
 * Выбранный - тёмный с белой подписью (как вкладка панели), остальные белые с волосяной границей; красного нет.
 */
export function FilterChips<T extends string>({ options, value, onChange, label }: { options: readonly FilterOption<T>[]; value: T | null; onChange: (id: T | null) => void; label: string }) {
  const { tokens } = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityLabel={label} testID="professions-filters" style={{ marginHorizontal: -16, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}>
      {options.map((option) => {
        const on = option.id === value;
        const key = option.id ?? "all";
        return (
          <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => onChange(option.id)} testID={`filter-${key}`} style={({ pressed }) => ({ minHeight: MIN_TARGET, justifyContent: "center", opacity: pressed ? 0.8 : 1 })}>
            <View
              testID={`filter-chip-${key}`}
              style={{ minHeight: 36, paddingHorizontal: 14, borderRadius: tokens.radiusChip, borderWidth: 1, borderColor: on ? tokens.text : tokens.line, backgroundColor: on ? tokens.text : tokens.surface, alignItems: "center", justifyContent: "center" }}
            >
              <Text variant="secondary" numberOfLines={1} style={{ color: on ? tokens.surface : tokens.text, fontFamily: sansFont("semibold") }}>
                {option.label}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** «?» справа от заголовка: пояснение раскрывается по нажатию, а не висит строкой на экране. Цель 44, кружок 22. */
export function HelpToggle({ label, open, onPress, testID }: { label: string; open: boolean; onPress: () => void; testID: string }) {
  const { tokens } = useTheme();
  const ink = open ? tokens.text : tokens.text2;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ expanded: open }} onPress={onPress} hitSlop={4} testID={testID} style={{ width: MIN_TARGET, height: MIN_TARGET, marginRight: -11, alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: ink, alignItems: "center", justifyContent: "center" }}>
        <Text variant="caption" bold style={{ color: ink, lineHeight: 15 }}>
          ?
        </Text>
      </View>
    </Pressable>
  );
}

/** Заголовок группы: интерес и серый кружок с числом; читалка слышит одну фразу «Анализ, 3 профессии». */
export function GroupHeading({ title, count, label, testID }: { title: string; count: number; label: string; testID?: string }) {
  return (
    <View accessible accessibilityRole="header" accessibilityLabel={label} testID={testID}>
      <SectionHeading title={title} count={count} />
    </View>
  );
}
