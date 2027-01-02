// Две строки под главной кнопкой (веб: components/portal/csca/QuickRows.tsx): ошибки к повторению, когда в банке что-то есть, и
// сколько дней до экзамена (ведёт к сессиям во вкладке «Об экзамене»). Вся строка - кнопка.
import { router } from "expo-router";
import { CalendarDays, Redo2, type LucideIcon } from "lucide-react-native";
import { Pressable, View } from "react-native";

import type { CscaHome, CscaSubject } from "@web/lib/portal/csca";
import type { cscaExamRow } from "@web/lib/portal/csca-path";

import { Chevron, HubCard, IconTile, RowLine, font } from "@/features/hub/parts";
import { CARD_PAD } from "@/features/learning/csca/parts";
import { subjectRoute } from "@/features/learning/csca/routes";
import { useLang } from "@/i18n/LangProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { Text } from "@/ui/Text";

function Row({ icon, title, note, hint, onPress, testID }: { icon: LucideIcon; title: string; note: string; hint: string; onPress: () => void; testID: string }) {
  const { tokens } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${note}`}
      accessibilityHint={hint}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64, paddingHorizontal: CARD_PAD, paddingVertical: 12, backgroundColor: pressed ? tokens.bg : undefined })}
    >
      <IconTile icon={icon} size={40} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="body" style={[font.rowTitle, { fontVariant: ["tabular-nums"] }]}>
          {title}
        </Text>
        <Text variant="secondary" tone="text2" style={font.sub}>
          {note}
        </Text>
      </View>
      <Chevron />
    </Pressable>
  );
}

export function QuickRows({ review, exam, subject, onOpenExam }: { review: CscaHome["review"]; exam: ReturnType<typeof cscaExamRow>; subject: CscaSubject; onOpenExam: () => void }) {
  const { t, format } = useLang();
  const c = t("csca");
  if (review.activeCount === 0 && !exam) return null;
  return (
    <HubCard testID="csca-quick" style={{ overflow: "hidden" }}>
      {review.activeCount > 0 ? (
        <Row icon={Redo2} title={c.reviewHeading} note={format(c.reviewDue, { count: String(review.dueCount) })} hint={c.reviewTitle} onPress={() => router.navigate(subjectRoute("/csca/review", subject))} testID="quick-review" />
      ) : null}
      {review.activeCount > 0 && exam ? <RowLine /> : null}
      {exam ? <Row icon={CalendarDays} title={exam.label} note={exam.dates} hint={c.sessionsHeading} onPress={onOpenExam} testID="quick-exam" /> : null}
    </HubCard>
  );
}
