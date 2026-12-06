// Части нового вида приложения («Живой EVO», 30.11.2026) для «Учёбы», «Ещё» и «Английского»: карточка без рамки с мягкой тенью,
// плитка значка, заголовок секции со счётчиком, полоса прогресса и строки-переходы (кнопки и чип - `controls.tsx`). Только
// оформление по токенам темы: данных и строк здесь нет, их передаёт экран.
import { ChevronRight, type LucideIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";

import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { GrowX, PressableScale } from "@/ui/motion";
import { Text } from "@/ui/Text";

/** Радиус карточки макета (20-22). */
export const CARD_RADIUS = 20;

/** Начертания макета в pt: заголовок карточки, крупное число, строка, подпись. Цифры моноширинные по ширине, но шрифт Golos. */
export const font = {
  cardTitle: { fontFamily: sansFont("bold"), fontSize: 19, lineHeight: 24 },
  big: { fontFamily: sansFont("bold"), fontSize: 34, lineHeight: 38, fontVariant: ["tabular-nums"] },
  rowTitle: { fontFamily: sansFont("semibold"), fontSize: 16, lineHeight: 21 },
  sub: { fontSize: 13.5, lineHeight: 18 },
  label: { fontFamily: sansFont("semibold"), fontSize: 13, lineHeight: 17 },
} satisfies Record<string, TextStyle>;

/** Крупный заголовок экрана (макет: 30, жирный). */
export function HubTitle({ children, testID }: { children: string; testID?: string }) {
  return (
    <Text variant="display" accessibilityRole="header" testID={testID} style={{ fontSize: 30, lineHeight: 36 }}>
      {children}
    </Text>
  );
}

/** Карточка: поверхность, радиус 20, мягкая тень в светлой теме; в тёмной тени нет, рамки нет ни в какой. */
export function HubCard({ children, style, testID }: { children: ReactNode; style?: StyleProp<ViewStyle>; testID?: string }) {
  const { tokens, scheme } = useTheme();
  return (
    <View testID={testID} style={[{ backgroundColor: tokens.surface, borderRadius: CARD_RADIUS, boxShadow: scheme === "dark" ? undefined : tokens.shadowCard }, style]}>
      {children}
    </View>
  );
}

/** Плитка значка на мягком красном (макет: 40-52 pt, радиус 12-14). Декоративная: смысл несёт подпись рядом. */
export function IconTile({ icon: Icon, size = 44 }: { icon: LucideIcon; size?: number }) {
  const { tokens } = useTheme();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size, borderRadius: size >= 48 ? 14 : 12, backgroundColor: tokens.accentSoft, alignItems: "center", justifyContent: "center" }}>
      <Icon size={Math.round(size * 0.48)} strokeWidth={1.8} color={tokens.accent} />
    </View>
  );
}

export function Chevron() {
  const { tokens } = useTheme();
  return <ChevronRight size={18} strokeWidth={2} color={tokens.text2} />;
}

/**
 * Заголовок секции (19 pt), серый круглый счётчик рядом, когда число есть (минимум 24 pt, а не ровно 24: при крупном шрифте цифра растёт, и
 * жёсткая высота её обрезала бы), и ссылка справа («Все тесты»), когда её передали. Ссылка
 * выше строки заголовка (цель 44 pt): строка растёт до неё, а отступы сверху и снизу на столько же меньше - заголовок стоит на месте.
 */
export function SectionHeading({ title, count = null, action = null }: { title: string; count?: number | null; action?: ReactNode }) {
  const { tokens } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: action ? -2 : 8, marginBottom: action ? -10 : 0 }}>
      <Text variant="heading" accessibilityRole="header" style={[font.cardTitle, { flexShrink: 1 }]}>
        {title}
      </Text>
      {count !== null ? (
        <View style={{ minWidth: 24, minHeight: 24, paddingHorizontal: 7, borderRadius: tokens.radiusChip, backgroundColor: tokens.line, alignItems: "center", justifyContent: "center" }}>
          <Text variant="caption" tone="text2" bold style={{ fontVariant: ["tabular-nums"] }}>
            {count}
          </Text>
        </View>
      ) : null}
      {action ? <View style={{ marginLeft: "auto" }}>{action}</View> : null}
    </View>
  );
}

/** Полоса прогресса макета: 8 pt, радиус 4, заливка цветом текста; читалка слышит одно название и долю (как `<progress>` веба). */
export function ProgressLine({ done, total, label, testID }: { done: number; total: number; label: string; testID?: string }) {
  const { tokens } = useTheme();
  const max = Math.max(total, 1);
  const ratio = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
  return (
    <View testID={testID} accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max, now: Math.min(done, max) }} style={{ height: 8, borderRadius: 4, backgroundColor: tokens.line, overflow: "hidden" }}>
      {/* Заполненная часть один раз вырастает слева направо (как полосы прогресса веба); при «Уменьшить движение» стоит сразу. */}
      <GrowX style={{ flex: 1 }} delay={0}>
        <View testID={testID ? `${testID}-fill` : undefined} style={{ height: 8, width: `${ratio * 100}%`, borderRadius: 4, backgroundColor: tokens.text }} />
      </GrowX>
    </View>
  );
}

/** Карточка-переход: нажимается вся (цель больше 44 pt) и чуть «садится» под пальцем. */
export function NavCard({ label, onPress, testID, children }: { label: string; onPress: () => void; testID?: string; children: ReactNode }) {
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={label} onPress={onPress} testID={testID}>
      <HubCard style={{ flexDirection: "row", alignItems: "center", gap: 14, padding: 16, minHeight: 72 }}>{children}</HubCard>
    </PressableScale>
  );
}

/** Строка списка внутри карточки: значок, название, значение справа и шеврон; линия-разделитель рисует `RowLine`. */
/** `chevron={false}` - действие на месте («Выйти»), а не переход: стрелки нет. */
/** `expanded` - строка раскрывает блок под карточкой («Страна поступления» в «Настройках»): читалка слышит «свёрнуто/развёрнуто». */
export function ListRow({ icon, title, value = null, label, onPress, inset = 16, chevron = true, expanded, testID }: { icon: LucideIcon; title: string; value?: string | null; label?: string; onPress: () => void; inset?: number; chevron?: boolean; expanded?: boolean; testID?: string }) {
  const { tokens } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? (value ? `${title}. ${value}` : title)}
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 60, paddingHorizontal: inset, paddingVertical: 8, backgroundColor: pressed ? tokens.bg : undefined })}
    >
      <IconTile icon={icon} size={40} />
      {/* Значение справа от названия, а когда рядом не помещается (экран 320 pt, длинное слово, крупный шрифт) - строкой под ним:
          фраза значения не рвётся посередине. */}
      <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: 12, rowGap: 2 }} testID={testID ? `${testID}-text` : undefined}>
        <Text variant="body" style={[font.rowTitle, { flexShrink: 1 }]}>
          {title}
        </Text>
        {value ? (
          <Text variant="secondary" tone="text2" style={[font.sub, { flexShrink: 1 }]}>
            {value}
          </Text>
        ) : null}
      </View>
      {chevron ? <Chevron /> : null}
    </Pressable>
  );
}

/** Волосяная линия между строками: начинается под текстом, а не под значком (`inset` + плитка 40 + просвет 12). */
export function RowLine({ inset = 16 }: { inset?: number }) {
  const { tokens } = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: tokens.line, marginLeft: inset + 52 }} />;
}
