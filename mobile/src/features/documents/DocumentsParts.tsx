// Общие части «нового вида» «Документов» (вариант B «Живой EVO», 30.11.2026): карточка-лист, заголовок группы со
// счётчиком, круглая кнопка строки и миниатюра документа. Цвета только из токенов; тень карточки - в светлой теме.
import { FileText, type LucideIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, View, type StyleProp, type ViewStyle } from "react-native";
import { SvgXml } from "react-native-svg";
import type { DocumentGuideView } from "@web/lib/portal/document-guides";

import { SampleImage } from "@/features/documents/GuideImages";
import { currentSample, FIRST_PAGE, pageAspect, sampleUrl } from "@/features/documents/guide-model";
import { SCHEME_RATIO, schemeXml } from "@/features/documents/GuideScheme";
import { tint } from "@/features/learning/csca/tint";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { Text } from "@/ui/Text";

/** Карточка: белый лист радиусом 22 без рамки, мягкая тень только в светлой теме. */
export function Panel({ children, style, testID }: { children: ReactNode; style?: StyleProp<ViewStyle>; testID?: string }) {
  const { tokens, scheme } = useTheme();
  return (
    <View testID={testID} style={[{ backgroundColor: tokens.surface, borderRadius: 22, padding: 16, gap: 12, boxShadow: scheme === "light" ? tokens.shadowCard : undefined }, style]}>
      {children}
    </View>
  );
}

/** Заголовок группы: 17 жирным и круглый счётчик; у «Нужно исправить» счётчик тёплый. Читалка слышит «название, число». */
export function SectionHead({ title, count, warm = false, testID }: { title: string; count: number; warm?: boolean; testID?: string }) {
  const { tokens } = useTheme();
  return (
    <View accessible accessibilityRole="header" accessibilityLabel={`${title}, ${count}`} testID={testID} style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4, marginTop: 6 }}>
      <Text variant="body" style={{ flexShrink: 1, fontSize: 17, lineHeight: 22, fontFamily: sansFont("bold") }}>
        {title}
      </Text>
      {/* Тёплый фон, а текст тёмный: цвет warn на своём оттенке не дотягивает до 4.5:1. */}
      <View testID={testID ? `${testID}-count` : undefined} style={{ minWidth: 24, paddingHorizontal: 8, paddingVertical: 2, borderRadius: tokens.radiusChip, backgroundColor: warm ? tint(tokens.warn, 16) : tokens.line, alignItems: "center" }}>
        <Text variant="caption" bold tone={warm ? "text" : "text2"} style={{ fontVariant: ["tabular-nums"] }}>
          {count}
        </Text>
      </View>
    </View>
  );
}

/** Круглая кнопка строки 48×48: спокойная на сером, у строк «исправить» - красная с белым значком. */
export function RoundButton({ icon: Icon, label, onPress, red = false, busy = false, testID }: { icon: LucideIcon; label: string; onPress: () => void; red?: boolean; busy?: boolean; testID?: string }) {
  const { tokens } = useTheme();
  const ink = red ? tokens.onAccent : tokens.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: busy, busy }}
      disabled={busy}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => ({ width: 48, height: 48, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: red ? tokens.accent : tokens.bg, transform: [{ scale: pressed ? tokens.pressScale : 1 }] })}
    >
      {busy ? <ActivityIndicator color={ink} /> : <Icon size={20} strokeWidth={2} color={ink} />}
    </Pressable>
  );
}

type Size = Readonly<{ width: number; height: number }>;

/**
 * Рамка образца в листе загрузки по пропорциям того, что в ней нарисуется (правка QA, 30.11.2026: схема стояла маленькой в
 * высокой пустой рамке): страница образца - по размерам из сборки, нарисованная схема - SCHEME_RATIO. Рамка вписана в `box`;
 * пропорции неизвестны (образец новее сборки) или рисовать нечего - рамка `box`, страница заполняет её (`cover`).
 */
export function sampleFrame(guide: DocumentGuideView, base: string, box: Size): Size {
  const page = currentSample(guide, FIRST_PAGE)?.page ?? null;
  const uri = page ? sampleUrl(base, page.src) : null;
  const ratio = page && uri ? pageAspect(page.src) : schemeXml(guide.sampleSrc) ? SCHEME_RATIO : null;
  if (!ratio) return box;
  return ratio >= box.width / box.height ? { width: box.width, height: Math.round(box.width / ratio) } : { width: Math.round(box.height * ratio), height: box.height };
}

/**
 * Миниатюра документа: настоящий образец справки «Пример» по адресу портала (`thumb` в строке, полный файл в листе), без
 * образца - нарисованная схема (`drawn`, во всю рамку) или значок файла. Превью своего загруженного файла не рисуется: файл
 * закрыт входом, а PDF картинкой не показать.
 */
export function DocumentThumb({ guide, base, width, height, radius, full = false, drawn = false, testID }: { guide: DocumentGuideView | null; base: string; width: number; height: number; radius: number; full?: boolean; drawn?: boolean; testID?: string }) {
  const { tokens } = useTheme();
  const page = guide ? (currentSample(guide, FIRST_PAGE)?.page ?? null) : null;
  const uri = page ? sampleUrl(base, full ? page.src : page.thumb) : null;
  const placeholder = page && full ? sampleUrl(base, page.thumb) : null;
  // Миниатюра декоративная (рамка скрыта от читалки): подпись схемы `role`/`aria-label` из файла образца не нужна, а на вебе
  // SvgXml отдаёт её в DOM как `ariaLabel` (предупреждение React «Invalid ARIA attribute»).
  const xml = !uri && drawn && guide ? schemeXml(guide.sampleSrc) : null;
  const icon = <FileText size={Math.round(width * 0.36)} strokeWidth={1.6} color={tokens.text2} />;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID={testID}
      style={{ width, height, borderRadius: radius, borderWidth: 1, borderColor: tokens.line, backgroundColor: tokens.bg, overflow: "hidden", alignItems: "center", justifyContent: "center" }}
    >
      {uri ? (
        <SampleImage uri={uri} placeholderUri={placeholder} fit="cover" fallback={icon} style={{ width: width - 2, height: height - 2 }} testID={testID ? `${testID}-image` : undefined} />
      ) : xml ? (
        <SvgXml xml={xml} width={width - 2} height={height - 2} testID={testID ? `${testID}-scheme` : undefined} />
      ) : (
        icon
      )}
    </View>
  );
}
