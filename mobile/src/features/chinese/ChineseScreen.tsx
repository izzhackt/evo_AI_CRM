// «Китайский» в приложении (09.12.2026, курсы 31.12.2026): карточка следующего бесплатного урока («Записаться», затем «Вы записаны»,
// «Перейти к уроку», ссылка, «Отменить запись»), курсы с записью и «Записи уроков». Правила и тексты общие с вебом
// (`@web/lib/portal/chinese-lesson` и `chinese-course`, словарь «chinese»); экран только рисует. Нет ни урока, ни курсов — одно пустое состояние.
import { CirclePlay } from "lucide-react-native";
import { ChineseIcon } from "@/features/hub/language-icons";
import { Linking, View } from "react-native";

import {
  chineseRecordingDate,
  type ChineseLessonRecording,
} from "@web/lib/portal/chinese-lesson";

import { loadErrorKey, useRefetchOnFocus } from "@/api/queries";
import { CourseList } from "@/features/chinese/CourseList";
import { useChineseCourses } from "@/features/chinese/course-queries";
import { LessonCard } from "@/features/chinese/LessonCard";
import { useChineseLesson } from "@/features/chinese/queries";
import { SectionBackRow } from "@/features/hub/SectionBackRow";
import { HubCard, HubTitle, ListRow, RowLine, font } from "@/features/hub/parts";
import { useLang } from "@/i18n/LangProvider";
import { CardSkeleton, EmptyBlock, InlineAlert } from "@/ui/CardParts";
import { Card, Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

/** «Записи уроков»: строка как у остальных списков (значок, тема, дата, стрелка); нажатие открывает ссылку так же, как
 * «Перейти к уроку». Пусто - ничего не рисуется. */
function Recordings({ items }: { items: readonly ChineseLessonRecording[] }) {
  const { lang, t } = useLang();
  if (items.length === 0) return null;
  return (
    <View style={{ gap: 10 }} testID="chinese-recordings">
      <Text variant="heading" accessibilityRole="header" style={font.cardTitle}>
        {t("chinese").recordsHeading}
      </Text>
      <HubCard style={{ overflow: "hidden" }}>
        {items.map((item, index) => (
          <View key={item.id}>
            {index > 0 ? <RowLine /> : null}
            <ListRow
              icon={CirclePlay}
              title={item.title}
              value={chineseRecordingDate(item.addedAt, lang)}
              onPress={() => void Linking.openURL(item.url).catch(() => undefined)}
              testID="chinese-recording"
            />
          </View>
        ))}
      </HubCard>
    </View>
  );
}

export function ChineseScreen() {
  const { m, t } = useLang();
  const c = t("chinese");
  useRefetchOnFocus();
  const lesson = useChineseLesson();
  const courses = useChineseCourses();
  const card = lesson.data;
  const list = courses.data;
  const hasLesson = Boolean(card?.lesson);
  const hasCourses = Boolean(list && list.courses.length > 0);
  const error = lesson.status === "error" ? lesson.error : courses.status === "error" ? courses.error : null;
  const refetch = () => { void lesson.refetch(); void courses.refetch(); };
  return (
    <Screen topInset={false} tabBar onRefresh={refetch} refreshing={lesson.isRefetching || courses.isRefetching}>
      <View style={{ gap: 16 }} testID="chinese-screen">
        <View>
          <SectionBackRow section="chinese" />
          <HubTitle testID="title-chinese">{c.title}</HubTitle>
        </View>
        {error ? (
          <InlineAlert message={m(loadErrorKey(error))} retryLabel={m("gate.retry")} onRetry={refetch} testID="chinese-load-error" />
        ) : !card || !list ? (
          <CardSkeleton label={m("state.loading")} lines={3} />
        ) : null}
        {card && hasLesson ? <LessonCard card={card} /> : null}
        {list ? <CourseList list={list} /> : null}
        {card && list && !hasLesson && !hasCourses ? (
          <View testID="chinese-empty">
            <Card>
              <EmptyBlock icon={ChineseIcon} title={c.emptyAllTitle} body={c.emptyAllBody} />
            </Card>
          </View>
        ) : null}
        {card ? <Recordings items={card.recordings} /> : null}
      </View>
    </Screen>
  );
}
