// Общие части карточек кабинета: шапка, пустое состояние, плашка сбоя с повтором,
// скелетон, ссылка-кнопка. Образец: src/components/portal/home/HomeParts.tsx (веб #1412).
import type { ReactNode } from "react";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";
import { Text } from "@/ui/Text";
import { ChevronDown, ChevronUp, type LucideIcon } from "lucide-react-native";

/** Минимальная цель нажатия: 44 pt (HIG, WCAG 2.5.8). */
export const MIN_TARGET = 44;

/** Шапка карточки: заголовок со счётчиком слева, переход справа. */
export function CardHead({ title, count = null, action = null, headingId }: { title: string; count?: number | null; action?: ReactNode; headingId?: string }) {
  const { tokens } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 }}>
        <Text variant="heading" accessibilityRole="header" nativeID={headingId} style={{ flexShrink: 1 }}>
          {title}
        </Text>
        {count ? (
          <View style={{ minWidth: 24, paddingHorizontal: 8, paddingVertical: 2, borderRadius: tokens.radiusChip, backgroundColor: tokens.accentSoft, alignItems: "center" }}>
            <Text variant="caption" tone="accent" bold accessibilityLabel={String(count)}>
              {count}
            </Text>
          </View>
        ) : null}
      </View>
      {action}
    </View>
  );
}

/** Текстовая ссылка (`.pt-link`) с целью нажатия не меньше 44 pt. `disabled`: пока идёт запрос, переход не нужен (как у `Button`). */
/** `expanded` - кнопка раскрывает и сворачивает строки на месте, а не ведёт на другой экран: читалка слышит «кнопка» и состояние. */
export function LinkButton({ label, onPress, testID, accessibilityHint, disabled = false, expanded }: { label: string; onPress: () => void; testID?: string; accessibilityHint?: string; disabled?: boolean; expanded?: boolean }) {
  const { tokens } = useTheme();
  const Arrow = expanded ? ChevronUp : ChevronDown;
  return (
    <Pressable
      accessibilityRole={expanded === undefined ? "link" : "button"}
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      hitSlop={4}
      style={{
        minHeight: MIN_TARGET,
        ...(expanded === undefined ? { justifyContent: "center" } : { flexDirection: "row", alignItems: "center", gap: 6 }),
        ...(disabled ? { opacity: 0.6 } : null),
      }}
    >
      <Text variant="secondary" tone="accent" bold>
        {label}
      </Text>
      {expanded === undefined ? null : <Arrow size={16} strokeWidth={2} color={tokens.accent} />}
    </Pressable>
  );
}

/**
 * Пустое состояние: значок в бледно-красном круге, заголовок, строка и действие. `compact` - одной строкой со значком
 * слева (веб, 18.11.2026: «Ближайшие даты» без дат не занимают пол-экрана под неделей).
 */
export function EmptyBlock({ icon: Icon, title, body = null, action = null, compact = false }: { icon: LucideIcon; title: string; body?: string | null; action?: ReactNode; compact?: boolean }) {
  const { tokens } = useTheme();
  if (compact) {
    return (
      <View accessible={false} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingTop: 4 }}>
        <View
          style={{ width: 36, height: 36, borderRadius: tokens.radiusChip, backgroundColor: tokens.accentSoft, alignItems: "center", justifyContent: "center" }}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Icon size={18} strokeWidth={1.75} color={tokens.accent} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="body" bold>
            {title}
          </Text>
          {body ? (
            <Text variant="secondary" tone="text2">
              {body}
            </Text>
          ) : null}
        </View>
      </View>
    );
  }
  return (
    <View accessible={false} style={{ alignItems: "flex-start", gap: 4 }}>
      <View
        style={{ width: 48, height: 48, borderRadius: tokens.radiusChip, backgroundColor: tokens.accentSoft, alignItems: "center", justifyContent: "center", marginBottom: 8 }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Icon size={20} strokeWidth={1.75} color={tokens.accent} />
      </View>
      <Text variant="body" bold>
        {title}
      </Text>
      {body ? (
        <Text variant="secondary" tone="text2">
          {body}
        </Text>
      ) : null}
      {action ? <View style={{ marginTop: 8 }}>{action}</View> : null}
    </View>
  );
}

/**
 * Плашка сбоя источника. Текст берёт вызывающий из словаря i18n, ответ сервера сюда
 * не попадает. Повтор: кнопка с целью 44 pt.
 */
export function InlineAlert({ message, retryLabel, onRetry, testID }: { message: string; retryLabel?: string; onRetry?: () => void; testID?: string }) {
  const { tokens } = useTheme();
  return (
    <View
      accessibilityRole="alert"
      testID={testID}
      style={{ gap: 4, padding: 12, borderRadius: tokens.radiusItem, borderWidth: 1, borderColor: tokens.error, backgroundColor: tokens.surface }}
    >
      <Text variant="secondary" tone="error">
        {message}
      </Text>
      {onRetry && retryLabel ? <LinkButton label={retryLabel} onPress={onRetry} /> : null}
    </View>
  );
}

/**
 * Блок скелетона: ровный цвет токена, без пульсации. Веб: скелетон не пульсирует (`portal/loading.tsx`, правило владельца
 * «без бесконечных анимаций»), поэтому и «Уменьшить движение» ему не нужно (G6). Читалке сообщает «загрузка» только родитель.
 */
export function Skeleton({ height = 16, width = "100%", radius = 6, style }: { height?: number; width?: number | `${number}%`; radius?: number; style?: StyleProp<ViewStyle> }) {
  const { tokens } = useTheme();
  return <View importantForAccessibility="no" accessibilityElementsHidden style={[{ height, width, borderRadius: radius, backgroundColor: tokens.skeleton }, style]} />;
}

/** Карточка-скелетон: заголовок и две строки. `label` читает читалка. */
export function CardSkeleton({ label, lines = 2, testID }: { label: string; lines?: number; testID?: string }) {
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityState={{ busy: true }} testID={testID} style={{ gap: 12 }}>
      <Skeleton height={22} width="55%" />
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} height={14} width={i === lines - 1 ? "70%" : "100%"} />
      ))}
    </View>
  );
}
