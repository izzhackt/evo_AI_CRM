// Строка «Китайский» на «Учёбе» (09.12.2026): ведёт в раздел и одной строкой говорит, когда следующий урок или что запись есть.
// Показывается, только когда раздел доступен студенту (`useChineseAccess`); сбой чтения строку не прячет: раздел сам покажет ошибку.
import { ChineseIcon } from "@/features/hub/language-icons";
import { View } from "react-native";

import { chineseLessonState, chineseLessonWhen } from "@web/lib/portal/chinese-lesson";

import { useChineseLesson } from "@/features/chinese/queries";
import { Chevron, IconTile, NavCard, font } from "@/features/hub/parts";
import { useLang } from "@/i18n/LangProvider";
import { useOpenSection } from "@/shell/open-section";
import { EnterItem } from "@/ui/motion";
import { Text } from "@/ui/Text";

export function ChineseStudyRow({ index }: { index: number }) {
  const { lang, shell, t } = useLang();
  const c = t("chinese");
  const openSection = useOpenSection();
  const card = useChineseLesson().data;
  const state = card ? chineseLessonState(card) : null;
  const when = card?.lesson ? chineseLessonWhen(card.lesson.startsAt, lang) : null;
  const sub = state === "empty" ? c.emptyTitle : when ? (state === "signed" ? `${c.signedUp} · ${when}` : when) : null;
  const title = shell["nav.chinese"];
  return (
    <EnterItem index={index}>
      <NavCard label={sub ? `${title}. ${sub}` : title} onPress={() => openSection("chinese", "/chinese")} testID="study-chinese">
        <IconTile icon={ChineseIcon} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="body" style={font.rowTitle}>
            {title}
          </Text>
          {sub ? (
            <Text variant="secondary" tone="text2" style={font.sub} testID="study-chinese-sub">
              {sub}
            </Text>
          ) : null}
        </View>
        <Chevron />
      </NavCard>
    </EnterItem>
  );
}
