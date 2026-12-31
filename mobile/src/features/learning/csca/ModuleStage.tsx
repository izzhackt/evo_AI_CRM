// Модуль в пути CSCA (веб: PathView.tsx, ModuleStage): свёрнут в строку (номер, название, сколько пройдено); открыт тот, где
// ученик сейчас. Тема - название, слово состояния и по пилюле на урок и практику; урок, в который ведёт главная кнопка,
// обведён красным. Темы без уроков одной свёрнутой строкой.
import { router } from "expo-router";
import { Fragment } from "react";
import { View } from "react-native";

import type { CscaSubject } from "@web/lib/portal/csca";
import type { CscaModuleStage, CscaPathTopic } from "@web/lib/portal/csca-path";

import { HubCard, font } from "@/features/hub/parts";
import { Disclosure } from "@/features/learning/csca/Disclosure";
import { CARD_PAD, Divider, PillButton } from "@/features/learning/csca/parts";
import { subjectParams } from "@/features/learning/csca/routes";
import { StateChip, TopicStrip } from "@/features/learning/csca/StateChip";
import { useLang } from "@/i18n/LangProvider";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { Text } from "@/ui/Text";

/** «Вы здесь»: этап пути, в который ведёт главная кнопка. */
export function Here() {
  const { t } = useLang();
  const { tokens } = useTheme();
  return (
    <View style={{ alignSelf: "flex-start", paddingHorizontal: 8, paddingVertical: 2, borderRadius: tokens.radiusChip, borderWidth: 1, borderColor: tokens.accent }}>
      <Text variant="caption" style={{ fontFamily: sansFont("semibold") }}>
        {t("csca")["path.here"]}
      </Text>
    </View>
  );
}

function TopicRow({ topic, currentLessonId, subject }: { topic: CscaPathTopic; currentLessonId: string | null; subject: CscaSubject }) {
  const { tokens } = useTheme();
  return (
    <View testID={`topic-${topic.topicKey}`} style={{ gap: 10, paddingHorizontal: CARD_PAD, paddingVertical: 14 }}>
      <View style={{ gap: 4 }}>
        <Text variant="body" style={[font.rowTitle, { fontSize: 15.5, lineHeight: 21 }]}>
          {topic.title}
        </Text>
        <StateChip state={topic.state} />
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {topic.lessons.map((lesson) => {
          const current = lesson.lessonId === currentLessonId;
          return (
            <PillButton
              key={lesson.lessonId}
              onPress={() => router.navigate({ pathname: "/csca/lesson/[lessonId]", params: { lessonId: lesson.lessonId, ...subjectParams(subject) } })}
              testID={`lesson-${lesson.lessonKey}`}
              style={current ? { borderWidth: 2, borderColor: tokens.accent } : undefined}
            >
              <Text variant="secondary" style={{ fontFamily: sansFont("semibold"), fontSize: 14, lineHeight: 18 }}>
                {lesson.kindLabel}
              </Text>
              <Text variant="secondary" tone={lesson.done ? "ok" : "text2"} style={{ fontFamily: sansFont("medium"), fontSize: 14, lineHeight: 18 }}>
                {lesson.meta}
              </Text>
            </PillButton>
          );
        })}
      </View>
    </View>
  );
}

export function ModuleStage({ stage, currentLessonId, subject }: { stage: CscaModuleStage; currentLessonId: string | null; subject: CscaSubject }) {
  const { t, format } = useLang();
  const c = t("csca");
  return (
    <HubCard testID={`module-${stage.section}`} style={{ overflow: "hidden" }}>
      <Disclosure
        defaultOpen={stage.status === "current"}
        minHeight={64}
        headerStyle={{ paddingHorizontal: CARD_PAD, paddingVertical: 14 }}
        headerTestID={`module-toggle-${stage.section}`}
        header={
          <View style={{ gap: 4 }}>
            <Text variant="caption" tone="text2" style={font.label}>
              {stage.label}
            </Text>
            <Text variant="body" style={font.rowTitle}>
              {stage.title}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, rowGap: 6, marginTop: 4 }}>
              <Text variant="secondary" tone="text2" style={font.sub}>
                {stage.progress}
              </Text>
              <TopicStrip states={stage.states} />
            </View>
            {stage.status === "current" ? <Here /> : null}
          </View>
        }
      >
        {stage.topics.length > 0 ? <Divider inset={0} /> : null}
        {stage.topics.map((topic, index) => (
          <Fragment key={topic.topicKey}>
            {index > 0 ? <Divider /> : null}
            <TopicRow topic={topic} currentLessonId={currentLessonId} subject={subject} />
          </Fragment>
        ))}
        {stage.quiet.length > 0 ? (
          <>
            <Divider />
            <Disclosure
              testID={`quiet-${stage.section}`}
              headerTestID={`quiet-toggle-${stage.section}`}
              headerStyle={{ paddingHorizontal: CARD_PAD }}
              header={
                <Text variant="secondary" tone="text2" style={[font.sub, { fontFamily: sansFont("semibold") }]}>
                  {format(c.quietTopics, { count: String(stage.quiet.length) })}
                </Text>
              }
            >
              <View style={{ paddingHorizontal: CARD_PAD, paddingBottom: 8 }}>
                {stage.quiet.map((topic) => (
                  <View key={topic.topicKey} testID={`topic-${topic.topicKey}`} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: 12, rowGap: 4, paddingVertical: 8 }}>
                    <Text variant="secondary" style={{ flexShrink: 1 }}>
                      {topic.title}
                    </Text>
                    {topic.state !== "not_started" ? <StateChip state={topic.state} /> : null}
                  </View>
                ))}
              </View>
            </Disclosure>
          </>
        ) : null}
      </Disclosure>
    </HubCard>
  );
}
