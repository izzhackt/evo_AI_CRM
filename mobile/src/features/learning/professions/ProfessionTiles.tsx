// Карточки «Профессий» в новом виде: фото сверху на всю ширину (16:9), под ним на белой поверхности название, строка о работе и
// метки интересов; у «Подходят вам» - процент совпадения над названием и сильные стороны. Вся карточка ведёт на страницу профессии.
import { View } from "react-native";

import { font } from "@/features/hub/parts";
import { PhotoCard, ScaleTags } from "@/features/learning/professions/ProfessionsParts";
import { ProfessionPhoto } from "@/features/learning/professions/ProfessionPhoto";
import { Text } from "@/ui/Text";

/** Название под фото (17 жирным, как заголовок модуля «Английского»). */
const TITLE = { ...font.cardTitle, fontSize: 17, lineHeight: 22 } as const;

/** Карточка каталога. Читалка слышит название, как и раньше (`accessibilityLabel`). */
export function ProfessionTile({ cardKey, title, summary, scales, onPress }: { cardKey: string; title: string; summary: string | null; scales: readonly string[]; onPress: () => void }) {
  return (
    <PhotoCard label={title} onPress={onPress} testID={`profession-${cardKey}`}>
      <ProfessionPhoto cardKey={cardKey} testID={`tile-photo-${cardKey}`} />
      <View style={{ padding: 16, gap: 8 }}>
        <Text variant="body" style={TITLE}>
          {title}
        </Text>
        {summary ? (
          <Text variant="secondary" tone="text2">
            {summary}
          </Text>
        ) : null}
        <ScaleTags labels={scales} />
      </View>
    </PhotoCard>
  );
}

/**
 * Карточка «Подходят вам»: процент (цветом текста, а не красным: это данные, а не тревога) над названием - на узком экране и при крупном
 * шрифте название не делит строку с числом и не рвётся посередине слова. Читалка слышит название, процент и сильные стороны.
 */
export function MatchCard({ cardKey, title, percent, percentLabel, reasons, onPress }: { cardKey: string; title: string; percent: number; percentLabel: string; reasons: string; onPress: () => void }) {
  return (
    <PhotoCard label={`${title}. ${percentLabel}. ${reasons}`} onPress={onPress} testID={`match-${cardKey}`}>
      <ProfessionPhoto cardKey={cardKey} testID={`match-photo-${cardKey}`} />
      <View style={{ padding: 16, gap: 4 }}>
        <Text variant="heading" style={[font.cardTitle, { fontVariant: ["tabular-nums"] }]} testID={`match-percent-${cardKey}`}>
          {percent}%
        </Text>
        <Text variant="body" style={TITLE}>
          {title}
        </Text>
        <Text variant="secondary" tone="text2" style={{ marginTop: 2 }}>
          {reasons}
        </Text>
      </View>
    </PhotoCard>
  );
}
