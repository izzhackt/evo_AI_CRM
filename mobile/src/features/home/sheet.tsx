// Общие части «Главной» в новом виде (вариант B «Живой EVO», одобрен владельцем 30.11.2026): карточки на листе под фото -
// поверхность со скруглением 22 и мягкой тенью (в тёмной теме без тени, рамки нет), заголовок раздела над карточкой с числом в
// сером кружке, плитки значков на мягкой подложке. Один набор на все блоки, чтобы карточки «Главной» не расходились видом.
import type { LucideIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";

import { sansFont } from "@/theme/fonts";
import { useTheme, type Tokens } from "@/theme/ThemeProvider";
import { Text } from "@/ui/Text";

/** Скругление карточек листа (макет: 20-22 pt). */
export const SHEET_CARD_RADIUS = 22;
/** Скругление верха листа под фото и на сколько лист заходит на фото. */
export const SHEET_RADIUS = 28;
export const SHEET_OVERLAP = 28;
/** Шапка «Главной»: отступ от низа её содержимого (пилюли шага) до края листа сверх захода листа, и высота пилюли (HomeHero). */
export const HERO_BOTTOM_GAP = 18;
export const HERO_PILL_HEIGHT = 48;
/** Кнопки на карточках листа (макет): главная красная 52 pt со скруглением 16, второстепенные 48 и 14. */
export const SHEET_PRIMARY_BUTTON = { minHeight: 52, borderRadius: 16 } as const;
export const SHEET_GHOST_BUTTON = { minHeight: 48, borderRadius: 14 } as const;
/** Размер заголовка раздела (макет: 17-20 pt, жирный). */
const SECTION_SIZE = 20;

/** Вид карточки листа: его же берут части, которые рисуют карточку сами (путь, лента вузов). */
export function sheetCardStyle(tokens: Tokens, scheme: "light" | "dark"): ViewStyle {
  return { backgroundColor: tokens.surface, borderRadius: SHEET_CARD_RADIUS, boxShadow: scheme === "dark" ? undefined : tokens.shadowCard };
}

export function SheetCard({ children, style, testID }: { children: ReactNode; style?: StyleProp<ViewStyle>; testID?: string }) {
  const { tokens, scheme } = useTheme();
  return (
    <View testID={testID} style={[sheetCardStyle(tokens, scheme), { padding: 16, gap: 12 }, style]}>
      {children}
    </View>
  );
}

/** Число у заголовка: серый кружок. Ноль не рисуется (как у CardHead): «0» ничего не сообщает. */
export function CountChip({ count, testID }: { count: number; testID?: string }) {
  const { tokens } = useTheme();
  return (
    <View testID={testID} style={{ minWidth: 26, height: 26, paddingHorizontal: 8, borderRadius: 13, backgroundColor: tokens.line, alignItems: "center", justifyContent: "center" }}>
      <Text variant="caption" tone="text2" bold accessibilityLabel={String(count)} maxFontSizeMultiplier={1.4} style={{ fontVariant: ["tabular-nums"] }}>
        {count}
      </Text>
    </View>
  );
}

/** Заголовок раздела над карточкой: 20 pt жирным, число в сером кружке, справа действие («Все», «?»). */
export function SectionHead({ title, count = null, action = null }: { title: string; count?: number | null; action?: ReactNode }) {
  return (
    <View style={{ minHeight: 32, flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 }}>
        <Text variant="heading" accessibilityRole="header" style={{ flexShrink: 1, fontFamily: sansFont("bold"), fontSize: SECTION_SIZE, lineHeight: SECTION_SIZE * 1.25 }}>
          {title}
        </Text>
        {count ? <CountChip count={count} /> : null}
      </View>
      {action}
    </View>
  );
}

/** Плитка значка: 52 у главного дела (мягкий красный), 40 у строк (подложка страницы). */
export function IconTile({ icon: Icon, size, accent = false }: { icon: LucideIcon; size: 40 | 52; accent?: boolean }) {
  const { tokens } = useTheme();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, borderRadius: size === 52 ? 14 : 12, alignItems: "center", justifyContent: "center", backgroundColor: accent ? tokens.accentSoft : tokens.bg }}
    >
      <Icon size={size === 52 ? 24 : 20} strokeWidth={1.75} color={accent ? tokens.accent : tokens.text2} />
    </View>
  );
}
