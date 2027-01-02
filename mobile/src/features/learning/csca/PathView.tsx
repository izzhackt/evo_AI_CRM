// Путь к экзамену (веб: components/portal/csca/PathView.tsx, модель @web/lib/portal/csca-path): диагностика, модули программы,
// пробный тест. Отметка слева говорит, что пройдено (галочка), где ученик сейчас (красная точка) и что впереди (пустой круг).
import { router } from "expo-router";
import { Check } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import type { CscaSubject } from "@web/lib/portal/csca";
import type { CscaPath, CscaStageStatus, CscaTestStage } from "@web/lib/portal/csca-path";

import { HubCard, SectionHeading, font } from "@/features/hub/parts";
import { cscaDayLabelSafe } from "@/features/learning/csca/format";
import { Meter } from "@/features/learning/csca/Meter";
import { Here, ModuleStage } from "@/features/learning/csca/ModuleStage";
import { CARD_PAD, PillButton } from "@/features/learning/csca/parts";
import { subjectParams, subjectRoute } from "@/features/learning/csca/routes";
import { useLang } from "@/i18n/LangProvider";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { LinkButton, MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

/** Диагностика и пробный тест: название, объём, прошлый результат и кнопка. Если тест и есть главный шаг, кнопка наверху. */
function TestStage({ stage, primary, subject }: { stage: CscaTestStage; primary: boolean; subject: CscaSubject }) {
  const { lang, t, format } = useLang();
  const c = t("csca");
  const last = stage.last;
  return (
    <HubCard testID={`stage-${stage.formKey}`} style={{ paddingHorizontal: CARD_PAD, paddingVertical: 14, gap: 4 }}>
      <Text variant="body" accessibilityRole="header" style={font.rowTitle}>
        {stage.title}
      </Text>
      <Text variant="secondary" tone="text2" style={font.sub}>
        {stage.meta}
      </Text>
      {stage.status === "current" ? <Here /> : null}
      {last ? (
        <Pressable
          accessibilityRole="link"
          onPress={() => router.navigate({ pathname: "/csca/test/[formId]", params: { formId: stage.formId, attempt: last.attemptId, ...subjectParams(subject) } })}
          testID={`test-last-${stage.formKey}`}
          style={{ minHeight: MIN_TARGET, justifyContent: "center", alignSelf: "flex-start" }}
        >
          <Text variant="secondary" style={[font.sub, { fontFamily: sansFont("semibold"), textDecorationLine: "underline" }]}>
            {format(c.testLast, { date: cscaDayLabelSafe(last.completedAt, lang, false), correct: String(last.correct), total: String(last.total) })}
          </Text>
        </Pressable>
      ) : null}
      {primary ? null : (
        <View style={{ marginTop: 6 }}>
          <PillButton label={stage.action} onPress={() => router.navigate({ pathname: "/csca/test/[formId]", params: { formId: stage.formId, ...subjectParams(subject) } })} testID={`test-open-${stage.formKey}`} />
        </View>
      )}
    </HubCard>
  );
}

/** Этап на линии пути: отметка слева, карточка справа. Линия идёт до отметки следующего этапа. */
function StageRow({ status, last, children }: { status: CscaStageStatus; last: boolean; children: ReactNode }) {
  const { tokens } = useTheme();
  const { t } = useLang();
  const ring = status === "done" ? tokens.ok : status === "current" ? tokens.accent : tokens.controlEdge;
  return (
    <View style={{ flexDirection: "row", gap: 10 }}>
      <View style={{ width: 24, alignItems: "center" }}>
        <View
          accessible={status === "done"}
          accessibilityLabel={status === "done" ? t("csca")["path.stageDone"] : undefined}
          style={{ marginTop: 18, width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: ring, backgroundColor: tokens.surface, alignItems: "center", justifyContent: "center" }}
        >
          {status === "done" ? <Check size={14} strokeWidth={3} color={tokens.ok} /> : null}
          {status === "current" ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: tokens.accent }} /> : null}
        </View>
        {last ? null : <View style={{ flex: 1, width: 2, marginTop: 4, marginBottom: -14, backgroundColor: tokens.line }} />}
      </View>
      <View style={{ flex: 1, paddingBottom: last ? 0 : 12 }}>{children}</View>
    </View>
  );
}

export function PathView({ path, subject }: { path: CscaPath; subject: CscaSubject }) {
  const { t, format } = useLang();
  const c = t("csca");
  return (
    <View style={{ gap: 10 }} testID="csca-path">
      <SectionHeading title={c["path.heading"]} action={<LinkButton label={c["path.map"]} onPress={() => router.navigate(subjectRoute("/csca/progress", subject))} testID="path-map" />} />
      <Text variant="secondary" tone="text2" style={font.sub} testID="path-progress">
        {format(c["path.topicsDone"], { done: String(path.topicsDone), total: String(path.topicsTotal) })}
      </Text>
      <Meter ratio={path.topicsTotal > 0 ? path.topicsDone / path.topicsTotal : 0} />
      <View style={{ marginTop: 4 }}>
        {path.stages.map((stage, index) => (
          <StageRow key={stage.kind === "test" ? stage.formId : `module-${stage.section}`} status={stage.status} last={index === path.stages.length - 1}>
            {stage.kind === "test"
              ? <TestStage stage={stage} primary={stage.formId === path.currentTestId} subject={subject} />
              // Ключ по состоянию: модуль, ставший текущим после урока, открывается сам (раскрытие задаётся один раз).
              : <ModuleStage key={stage.status === "current" ? "current" : "other"} stage={stage} currentLessonId={path.currentLessonId} subject={subject} />}
          </StageRow>
        ))}
      </View>
    </View>
  );
}
