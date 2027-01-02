// Строка «Китайский» на «Учёбе»: ведёт в раздел и одной строкой говорит главное — когда следующий урок или что запись есть
// (на урок или курс), а без них — что набор на курсы открыт. Показывается, только когда раздел доступен студенту
// (`useChineseAccess`); сбой чтения строку не прячет: раздел сам покажет ошибку.
import { ChineseIcon } from "@/features/hub/language-icons";
import { View } from "react-native";

import { chineseLessonState, chineseLessonWhen } from "@web/lib/portal/chinese-lesson";

import { useChineseCourses } from "@/features/chinese/course-queries";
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
  const courses = useChineseCourses().data?.courses;
  const state = card ? chineseLessonState(card) : null;
  const when = card?.lesson ? chineseLessonWhen(card.lesson.startsAt, lang) : null;
  const mine = courses?.find((course) => course.signedUp);
  const sub = when
    ? state === "signed" ? `${c.signedUp} · ${when}` : when
    : mine ? `${c.signedUp} · ${mine.title}`
    : courses?.some((course) => course.open) ? c.coursesOpen
    : state === "empty" && courses ? c.emptyAllTitle
    : null;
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
