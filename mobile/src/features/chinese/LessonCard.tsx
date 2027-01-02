// Карточка следующего бесплатного урока: «Записаться», затем «Вы записаны», «Перейти к уроку», ссылка, «Отменить запись».
// Без урока карточки нет. Правила общие с вебом (`@web/lib/portal/chinese-lesson`).
import * as Clipboard from "expo-clipboard";
import { Copy } from "lucide-react-native";
import { useState } from "react";
import { Linking, Pressable, View } from "react-native";

import {
  chineseLessonLinkText,
  chineseLessonState,
  chineseLessonWhen,
  type ChineseLessonCard,
} from "@web/lib/portal/chinese-lesson";

import { useChineseLessonWrite } from "@/features/chinese/queries";
import { PrimaryButton, SecondaryButton, StatusChip } from "@/features/hub/controls";
import { HubCard, font } from "@/features/hub/parts";
import { useLang } from "@/i18n/LangProvider";
import { InlineAlert, MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

type Notice = "unavailable" | "changed" | null;

export function LessonCard({ card }: { card: ChineseLessonCard }) {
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
