// «Китайский» в приложении (09.12.2026, курсы 31.12.2026): карточка следующего бесплатного урока («Записаться», затем «Вы записаны»,
// «Перейти к уроку», ссылка, «Отменить запись»), курсы с записью и «Записи уроков». Правила и тексты общие с вебом
// (`@web/lib/portal/chinese-lesson` и `chinese-course`, словарь «chinese»); экран только рисует. Нет ни урока, ни курсов — одно пустое состояние.
import * as Clipboard from "expo-clipboard";
import { CirclePlay, Copy } from "lucide-react-native";
import { ChineseIcon } from "@/features/hub/language-icons";
import { useState } from "react";
import { Linking, Pressable, View } from "react-native";

import {
  chineseLessonLinkText,
  chineseLessonState,
  chineseLessonWhen,
  chineseRecordingDate,
  type ChineseLessonCard,
  type ChineseLessonRecording,
} from "@web/lib/portal/chinese-lesson";

import { loadErrorKey, useRefetchOnFocus } from "@/api/queries";
import { CourseList } from "@/features/chinese/CourseList";
import { useChineseCourses } from "@/features/chinese/course-queries";
import { useChineseLesson, useChineseLessonWrite } from "@/features/chinese/queries";
import { PrimaryButton, SecondaryButton, StatusChip } from "@/features/hub/controls";
import { SectionBackRow } from "@/features/hub/SectionBackRow";
import { HubCard, HubTitle, ListRow, RowLine, font } from "@/features/hub/parts";
import { useLang } from "@/i18n/LangProvider";
import { CardSkeleton, EmptyBlock, InlineAlert, MIN_TARGET } from "@/ui/CardParts";
import { Card, Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

type Notice = "unavailable" | "changed" | null;

function LessonCard({ card }: { card: ChineseLessonCard }) {
  const { lang, t } = useLang();
  const c = t("chinese");
  const write = useChineseLessonWrite();
  const [notice, setNotice] = useState<Notice>(null);
  const [copied, setCopied] = useState<"done" | "failed" | null>(null);
  const state = chineseLessonState(card);
  const lesson = card.lesson;
  // Без урока карточки нет: пустое состояние раздела одно и живёт в самом экране.
  if (state === "empty" || lesson === null) return null;
  const run = (kind: "sign_up" | "cancel") => {
    setCopied(null);
    write.mutate({ kind, lessonId: lesson.id }, {
      onSuccess: () => setNotice(null),
      // Урок снят или заменён (409): карточку перечитывает запрос, экран говорит, что показан актуальный урок.
      onError: (error) => setNotice((error as { kind?: string }).kind === "conflict" ? "changed" : "unavailable"),
    });
  };
  const copy = async () => {
    try {
      await Clipboard.setStringAsync(lesson.joinUrl ?? "");
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  };
  const joinUrl = lesson.joinUrl;
  return (
    <HubCard style={{ padding: 16, gap: 12 }} testID="chinese-lesson-card">
      <Text variant="secondary" tone="text2" style={font.label}>
        {c.nextLesson}
      </Text>
      <Text variant="heading" accessibilityRole="header" style={font.cardTitle}>
        {lesson.title ?? c.lessonTitleFallback}
      </Text>
      <Text variant="secondary" tone="text2" style={font.sub} testID="chinese-lesson-when">
        {chineseLessonWhen(lesson.startsAt, lang)}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <StatusChip label={c.free} tone="neutral" />
        {state === "signed" ? <StatusChip label={c.signedUp} tone="ok" testID="chinese-signed" /> : null}
      </View>
      {state === "open" ? (
        <PrimaryButton label={write.isPending ? c.signingUp : c.signUp} onPress={() => run("sign_up")} testID="chinese-sign-up" />
      ) : (
        <>
          <PrimaryButton label={c.join} onPress={() => joinUrl && void Linking.openURL(joinUrl).catch(() => undefined)} testID="chinese-join" />
          <View style={{ gap: 8 }} testID="chinese-link-row">
            <Text variant="secondary" tone="text2" style={font.label}>
              {c.linkLabel}
            </Text>
            <Text variant="body" selectable testID="chinese-link-text">
              {chineseLessonLinkText(joinUrl ?? "")}
            </Text>
            <SecondaryButton label={copied === "done" ? c.copied : c.copyLink} icon={Copy} onPress={() => void copy()} testID="chinese-copy" />
          </View>
          <Pressable accessibilityRole="button" onPress={() => run("cancel")} disabled={write.isPending} testID="chinese-cancel" style={{ minHeight: MIN_TARGET, justifyContent: "center", alignSelf: "flex-start" }}>
            <Text variant="secondary" tone="accent" bold>
              {write.isPending ? c.cancelling : c.cancel}
            </Text>
          </Pressable>
        </>
      )}
      {copied === "failed" ? <InlineAlert message={c.copyFailed} testID="chinese-copy-failed" /> : null}
      {notice === "unavailable" ? <InlineAlert message={c.errorUnavailable} testID="chinese-error" /> : null}
      {notice === "changed" ? <Text variant="secondary" tone="text2" testID="chinese-changed">{c.errorChanged}</Text> : null}
    </HubCard>
  );
}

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
