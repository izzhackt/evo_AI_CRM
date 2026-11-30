// Сводка «Документов», новый вид (вариант B, 30.11.2026): кольцо по дуге на документ (принято, на проверке, исправить,
// не загружено) с «принято / всего» в центре и легенда справа. Заменила крупное число и полосу «Чеклиста».
import { View } from "react-native";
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

/** Цвет дуги и точки легенды: «на проверке» - цвет статуса «на проверке» в приложении (StatusPill `info`). */
export function groupColor(kind: ChecklistGroup, tokens: Tokens): string {
  return kind === "approved" ? tokens.ok : kind === "review" ? tokens.text : kind === "fix" ? tokens.warn : tokens.line;
}

function LegendRow({ kind, label, count }: { kind: ChecklistGroup; label: string; count: number }) {
  const { tokens } = useTheme();
  return (
    <View accessible accessibilityLabel={`${label}: ${count}`} testID={`legend-${kind}`} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 26 }}>
      <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: groupColor(kind, tokens) }} />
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
  const { tokens } = useTheme();
  const { m, t, format } = useLang();
  const strings = t("admission");
  const share = `${strings.acceptedLabel} ${format(strings.acceptedShare, { approved: String(counts.approved), total: String(total) })}`;
  return (
    <Panel testID="documents-summary" style={{ flexDirection: "row", alignItems: "center", gap: 18, padding: 18 }}>
      <View style={{ width: SIZE, height: SIZE }}>
        <Svg width={SIZE} height={SIZE} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="documents-ring">
          {ringArcs(counts).map((arc, index) => (
            <Path key={index} d={arcPath(SIZE / 2, RADIUS, arc)} stroke={groupColor(arc.kind, tokens)} strokeWidth={RING} fill="none" testID={`ring-arc-${arc.kind}`} />
          ))}
        </Svg>
        <View accessible accessibilityLabel={share} testID="checklist-share" style={{ position: "absolute", top: RING, left: RING, right: RING, bottom: RING, alignItems: "center", justifyContent: "center" }}>
          {/* Число в кольце не растёт со шрифтом системы: оно стоит внутри круга, читалка слышит его подписью. */}
          <Text variant="title" maxFontSizeMultiplier={1} numberOfLines={1} adjustsFontSizeToFit style={{ fontSize: 27, lineHeight: 31, fontFamily: sansFont("bold"), fontVariant: ["tabular-nums"] }}>
            {`${counts.approved}/${total}`}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <View style={{ width: 7, height: 7, borderRadius: 2, backgroundColor: tokens.ok }} />
            <Text variant="caption" tone="text2" maxFontSizeMultiplier={1} style={{ fontSize: 12.5, lineHeight: 16, fontFamily: sansFont("semibold") }}>
              {strings.acceptedLabel.toLocaleLowerCase()}
            </Text>
          </View>
        </View>
      </View>
      <View style={{ flex: 1, gap: 8 }}>
        <LegendRow kind="review" label={strings["docStatus.submitted"]} count={counts.review} />
        <LegendRow kind="fix" label={m("docs.legendFix")} count={counts.fix} />
        <LegendRow kind="missing" label={m("docs.groupMissing")} count={counts.missing} />
      </View>
    </Panel>
  );
}
