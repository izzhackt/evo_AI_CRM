// «Китайский» в приложении (09.12.2026): карточка следующего бесплатного урока («Записаться», затем «Вы записаны», «Перейти к уроку»,
// строка ссылки с «Скопировать», «Отменить запись») и «Записи уроков» (список ссылок от администратора; пусто - раздела нет). Правила и тексты общие с вебом
// (`@web/lib/portal/chinese-lesson`, словарь «chinese»); экран только рисует. Без урока - «Следующий урок скоро».
import * as Clipboard from "expo-clipboard";
import { Copy } from "lucide-react-native";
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
import { useChineseLesson, useChineseLessonWrite } from "@/features/chinese/queries";
import { PrimaryButton, SecondaryButton, StatusChip } from "@/features/hub/controls";
import { SectionBackRow } from "@/features/hub/SectionBackRow";
import { HubCard, HubTitle, font } from "@/features/hub/parts";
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
  if (state === "empty" || lesson === null) {
    return (
      <Card>
        <EmptyBlock icon={ChineseIcon} title={c.emptyTitle} body={c.emptyBody} />
      </Card>
    );
  }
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

/** «Записи уроков»: тема и дата, нажатие открывает ссылку так же, как «Перейти к уроку». Пусто - ничего не рисуется. */
function Recordings({ items }: { items: readonly ChineseLessonRecording[] }) {
  const { lang, t } = useLang();
  if (items.length === 0) return null;
  return (
    <View style={{ gap: 10 }} testID="chinese-recordings">
      <Text variant="heading" accessibilityRole="header" style={font.cardTitle}>
        {t("chinese").recordsHeading}
      </Text>
      <Card>
        {items.map((item) => (
          <Pressable
            key={item.id}
            accessibilityRole="link"
            onPress={() => void Linking.openURL(item.url).catch(() => undefined)}
            testID="chinese-recording"
            style={{ minHeight: MIN_TARGET, justifyContent: "center", gap: 2 }}
          >
            <Text variant="body" style={font.rowTitle}>{item.title}</Text>
            <Text variant="secondary" tone="text2" style={font.sub}>{chineseRecordingDate(item.addedAt, lang)}</Text>
          </Pressable>
        ))}
      </Card>
    </View>
  );
}

export function ChineseScreen() {
  const { m, t } = useLang();
  const c = t("chinese");
  useRefetchOnFocus();
  const lesson = useChineseLesson();
  return (
    <Screen topInset={false} tabBar onRefresh={() => void lesson.refetch()} refreshing={lesson.isRefetching}>
      <View style={{ gap: 16 }} testID="chinese-screen">
        <View>
          <SectionBackRow section="chinese" />
          <HubTitle testID="title-chinese">{c.title}</HubTitle>
        </View>
        {lesson.data ? (
          <LessonCard card={lesson.data} />
        ) : lesson.status === "error" ? (
          <InlineAlert message={m(loadErrorKey(lesson.error))} retryLabel={m("gate.retry")} onRetry={() => void lesson.refetch()} testID="chinese-load-error" />
        ) : (
          <CardSkeleton label={m("state.loading")} lines={3} />
        )}
        {lesson.data ? <Recordings items={lesson.data.recordings} /> : null}
      </View>
    </Screen>
  );
}
