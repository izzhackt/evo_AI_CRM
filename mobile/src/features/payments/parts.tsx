// Общие части «Оплаты» в новом виде («Живой EVO», 01.12.2026): заголовок раздела с кнопкой справа, чип состояния строки платежа,
// волосяная линия между строками карточки и значок файла по имени. Только оформление по токенам темы: данных и строк здесь нет.
import { FileText, Image as ImageIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import type { PortalTone } from "@/domain/documents-model";
import { StatusChip } from "@/features/hub/controls";
import { font } from "@/features/hub/parts";
import { useTheme } from "@/theme/ThemeProvider";
import { Text } from "@/ui/Text";

/** Скругление кнопок и файлов в строках - как у кнопок нового вида (`hub/controls.tsx`). */
export const CONTROL_RADIUS = 14;

/** Кнопки формы и строки (`ui/Button`): высота и скругление кнопок нового вида (`PrimaryButton`, `SecondaryButton`). */
export const FORM_BUTTON = { minHeight: 50, borderRadius: CONTROL_RADIUS } as const;

/**
 * Заголовок раздела (19 pt, как `SectionHeading` «Учёбы») с кнопкой справа. Когда рядом не помещается (320 pt, крупный шрифт),
 * кнопка уходит строкой ниже, а слово заголовка не рвётся посередине.
 */
export function PaySectionHead({ title, action = null }: { title: string; action?: ReactNode }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: 12, rowGap: 8, marginTop: action ? 0 : 8 }}>
      <Text variant="heading" accessibilityRole="header" style={font.cardTitle}>
        {title}
      </Text>
      {action}
    </View>
  );
}

/**
 * Состояние строки платежа словом: «Принято» - зелёным чипом «Учёбы», проблема («Нужно исправить», «просрочено») - красным словом на
 * мягком красном, остальное («На проверке», «Нет чека», «Возврат») - серым. Слово несёт смысл, цвет только подкрепляет.
 */
export function PayStatusChip({ label, tone, testID }: { label: string; tone: PortalTone; testID?: string }) {
  const { tokens } = useTheme();
  if (tone !== "danger") return <StatusChip label={label} tone={tone === "ok" ? "ok" : "neutral"} testID={testID} />;
  return (
    <View testID={testID} style={{ minHeight: 22, paddingHorizontal: 8, justifyContent: "center", borderRadius: tokens.radiusChip, backgroundColor: tokens.accentSoft }}>
      <Text variant="tab" bold tone="error">
        {label}
      </Text>
    </View>
  );
}

/** Волосяная линия между строками карточки: начинается под текстом строки (`inset`), а не от края. */
export function Divider({ inset = 16 }: { inset?: number }) {
  const { tokens } = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: tokens.line, marginLeft: inset }} />;
}

/** Значок файла чека (декоративный, смысл несёт имя рядом): картинка для JPG и PNG, документ для остального (PDF). */
export function FileIcon({ name }: { name: string }) {
  const { tokens } = useTheme();
  const image = /\.(png|jpe?g)$/iu.test(name);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {image ? <ImageIcon size={16} strokeWidth={1.75} color={tokens.text2} /> : <FileText size={16} strokeWidth={1.75} color={tokens.text2} />}
    </View>
  );
}
