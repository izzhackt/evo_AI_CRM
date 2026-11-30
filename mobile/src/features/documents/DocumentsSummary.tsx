// Сводка «Документов», новый вид (вариант B, 30.11.2026): кольцо по дуге на документ (принято, на проверке, исправить,
// не загружено) с «принято / всего» в центре и легенда справа. Заменила крупное число и полосу «Чеклиста».
import { useWindowDimensions, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { arcPath, ringArcs, type ChecklistGroup, type GroupCounts } from "@/features/documents/checklist-groups";
import { Panel } from "@/features/documents/DocumentsParts";
import { useLang } from "@/i18n/LangProvider";
import { sansFont } from "@/theme/fonts";
import { useTheme, type Tokens } from "@/theme/ThemeProvider";
import { Text } from "@/ui/Text";

const SIZE = 112;
const RING = 14;
const RADIUS = (SIZE - RING) / 2;
/**
 * Ширина подписи под числом: «■ принято» входит в одну строку, а длинная подпись (KY «■ кабыл алынды») переносится на вторую
 * и обе строки стоят по центру круга, не касаясь кольца (внутренний круг - 84 pt, на высоте второй строки хорда около 60).
 */
const LABEL_WIDTH = 68;

/**
 * Цвет дуги и точки легенды: «на проверке» - цвет статуса «на проверке» в приложении (StatusPill `info`). «Не загружено» в светлой
 * теме - тихая дорожка `line`, а в тёмной `line` на карточке почти не виден (1.17:1), кольцо казалось пустым: там край контрола
 * `controlEdge` (3.63:1, SC 1.4.11).
 */
export function groupColor(kind: ChecklistGroup, tokens: Tokens, scheme: "light" | "dark" = "light"): string {
  if (kind === "approved") return tokens.ok;
  if (kind === "review") return tokens.text;
  if (kind === "fix") return tokens.warn;
  return scheme === "dark" ? tokens.controlEdge : tokens.line;
}

function LegendRow({ kind, label, count, compact }: { kind: ChecklistGroup; label: string; count: number; compact: boolean }) {
  const { tokens, scheme } = useTheme();
  return (
    <View accessible accessibilityLabel={`${label}: ${count}`} testID={`legend-${kind}`} style={{ flexDirection: "row", alignItems: "center", gap: compact ? 8 : 10, minHeight: 26 }}>
      <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: groupColor(kind, tokens, scheme) }} />
      <Text variant="secondary" style={{ flex: 1 }}>
        {label}
      </Text>
      <Text variant="secondary" bold style={{ fontFamily: sansFont("bold"), fontVariant: ["tabular-nums"] }}>
        {count}
      </Text>
    </View>
  );
}

export function DocumentsSummary({ counts, total }: { counts: GroupCounts; total: number }) {
  const { tokens, scheme } = useTheme();
  const { m, t, format } = useLang();
  const strings = t("admission");
  const share = `${strings.acceptedLabel} ${format(strings.acceptedShare, { approved: String(counts.approved), total: String(total) })}`;
  // Узкий телефон (iPhone SE, 320 pt): поля и зазор меньше, иначе подпись легенды «На проверке» уходит на вторую строку.
  const compact = useWindowDimensions().width < 360;
  return (
    <Panel testID="documents-summary" style={{ flexDirection: "row", alignItems: "center", gap: compact ? 12 : 18, padding: compact ? 14 : 18 }}>
      <View style={{ width: SIZE, height: SIZE }}>
        <Svg width={SIZE} height={SIZE} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="documents-ring">
          {ringArcs(counts).map((arc, index) => (
            <Path key={index} d={arcPath(SIZE / 2, RADIUS, arc)} stroke={groupColor(arc.kind, tokens, scheme)} strokeWidth={RING} fill="none" testID={`ring-arc-${arc.kind}`} />
          ))}
        </Svg>
        <View accessible accessibilityLabel={share} testID="checklist-share" style={{ position: "absolute", top: RING, left: RING, right: RING, bottom: RING, alignItems: "center", justifyContent: "center" }}>
          {/* Число в кольце не растёт со шрифтом системы: оно стоит внутри круга, читалка слышит его подписью. */}
          <Text variant="title" maxFontSizeMultiplier={1} numberOfLines={1} adjustsFontSizeToFit style={{ fontSize: 27, lineHeight: 31, fontFamily: sansFont("bold"), fontVariant: ["tabular-nums"] }}>
            {`${counts.approved}/${total}`}
          </Text>
          {/* Точка - часть строки (вложенный View): подпись переносится по центру, а точка держится у первого слова
              (неразрывный пробел). Раньше точка и подпись стояли рядом, и KY «кабыл алынды» в две строки упиралась в кольцо. */}
          <Text
            variant="caption"
            tone="text2"
            maxFontSizeMultiplier={1}
            numberOfLines={2}
            testID="checklist-share-label"
            style={{ maxWidth: LABEL_WIDTH, textAlign: "center", fontSize: 12.5, lineHeight: 16, fontFamily: sansFont("semibold") }}
          >
            <View testID="checklist-share-dot" style={{ width: 7, height: 7, borderRadius: 2, backgroundColor: tokens.ok }} />
            {`\u00A0${strings.acceptedLabel.toLocaleLowerCase()}`}
          </Text>
        </View>
      </View>
      <View style={{ flex: 1, gap: 8 }}>
        <LegendRow compact={compact} kind="review" label={strings["docStatus.submitted"]} count={counts.review} />
        <LegendRow compact={compact} kind="fix" label={m("docs.legendFix")} count={counts.fix} />
        <LegendRow compact={compact} kind="missing" label={m("docs.groupMissing")} count={counts.missing} />
      </View>
    </Panel>
  );
}
