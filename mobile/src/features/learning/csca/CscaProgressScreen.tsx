// Прогресс (контракт §9; веб: math/progress/page.tsx): охват программы с полосой, серия дней по Бишкеку, темп против
// ориентира экзамена, банк ошибок с кнопкой «Повторить ошибки», темы по модулям программы, история тестов и подпись о том,
// что итог это оценка EVO, а не балл CSCA. Прогресс видит только сам студент. Поясняющих строк сайта (вводная, как считаются
// темы, что засчитывает день) нет: на экране заголовки, данные и кнопки (замечание владельца 01.12.2026). Блока «Темп» без данных
// тоже нет: «Темп появится после теста на время» убрано вместе с его заголовком (02.12.2026).
// Новый вид (01.12.2026, как «Учёба»): сводка строками со значками в одной карточке, модули карточками с темами через
// волосяную линию, история тестов строками-переходами с шевроном.
import { router } from "expo-router";
import { BookOpenCheck, Flame, Gauge, Redo2, Timer, type LucideIcon } from "lucide-react-native";
import { Fragment, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import type { CscaSubject } from "@web/lib/portal/csca";

import { loadErrorKey } from "@/api/queries";
import { Chevron, HubCard, IconTile, RowLine, SectionHeading, font } from "@/features/hub/parts";
import { Meter, PaceMeter } from "@/features/learning/csca/Meter";
import { CARD_PAD, Divider, PillButton } from "@/features/learning/csca/parts";
import { historyRows, keepCountTogether, paceFill, progressSections } from "@/features/learning/csca/progress-model";
import { cscaTopicsFallback, subjectParams, subjectRoute } from "@/features/learning/csca/routes";
import { StateChip, TopicStrip } from "@/features/learning/csca/StateChip";
import { useCscaHome, useCscaProgress } from "@/features/learning/queries";
import { StackPage, SubHeader, useBack } from "@/features/learning/ui";
import { useLang } from "@/i18n/LangProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { CardSkeleton, InlineAlert, MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

/** Строка сводки: значок, подпись над значением, под ним полоса или пояснение данными. */
function StatItem({ icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12, paddingHorizontal: CARD_PAD, paddingVertical: 14 }}>
      <IconTile icon={icon} size={40} />
      <View style={{ flex: 1, gap: 6 }}>
        <Text variant="caption" tone="text2" style={font.label} accessibilityRole="header">
          {title}
        </Text>
        {children}
      </View>
    </View>
  );
}

export function CscaProgressScreen({ subject = "math" }: { subject?: CscaSubject }) {
  const { lang, m, t, format } = useLang();
  const { tokens } = useTheme();
  const back = useBack(cscaTopicsFallback(subject));
  const c = t("csca");
  const progress = useCscaProgress(subject);
  const home = useCscaHome(true, subject);
  const data = progress.data;
  const header = <SubHeader title={c.progressTitle} subtitle={c[`subjectName.${subject}`]} onBack={back} backLabel={c.backToHome} testID="progress-title" />;
  if (!data) {
    return (
      <StackPage header={header} testID="progress-screen">
        {progress.status === "error" ? (
          <InlineAlert message={m(loadErrorKey(progress.error))} retryLabel={m("gate.retry")} onRetry={() => void progress.refetch()} testID="progress-load-error" />
        ) : (
          <HubCard style={{ padding: CARD_PAD }}>
            <CardSkeleton label={m("state.loading")} lines={4} />
          </HubCard>
        )}
      </StackPage>
    );
  }
  const sections = progressSections(data, home.data, lang, c);
  const history = historyRows(data, home.data, lang, c);
  const { coverage, streak, pace, review } = data;
  return (
    <StackPage header={header} testID="progress-screen">
      <HubCard style={{ overflow: "hidden" }} testID="progress-summary">
        <StatItem icon={BookOpenCheck} title={c.coverageHeading}>
          <Text variant="body" style={font.rowTitle} testID="progress-coverage">
            {keepCountTogether(format(c.coverageBody, { done: String(coverage.topicsWithCompletedLesson), total: String(coverage.topicsTotal) }))}
          </Text>
          <Meter ratio={coverage.topicsTotal > 0 ? coverage.topicsWithCompletedLesson / coverage.topicsTotal : 0} testID="progress-coverage-meter" />
        </StatItem>
        <RowLine />
        <StatItem icon={Flame} title={c.streakHeading}>
          <Text variant="body" style={font.rowTitle} testID="progress-streak">
            {format(c.streakCurrent, { count: String(streak.current) })}
          </Text>
          <Text variant="secondary" tone="text2" style={font.sub}>
            {format(c.streakBest, { count: String(streak.best) })}
          </Text>
        </StatItem>
        <RowLine />
        {/* Темп - данные: среднее время на задание и ориентир экзамена. Пока ответов со временем нет, у блока нет содержимого, и он не рисуется
            целиком (заголовок «Темп» без строки под ним не нужен): «Темп появится после теста на время» убрано, решение владельца 02.12.2026. */}
        {pace.avgSeconds !== null ? (
          <>
            <StatItem icon={Gauge} title={c.paceHeading}>
              <Text variant="body" style={font.rowTitle} testID="progress-pace">
                {format(c.paceBody, { avg: String(pace.avgSeconds), budget: String(pace.budgetSeconds) })}
              </Text>
              <View style={{ marginTop: 4 }}>
                <PaceMeter ratio={paceFill(pace.avgSeconds, pace.budgetSeconds)} testID="progress-pace-meter" />
              </View>
            </StatItem>
            <RowLine />
          </>
        ) : null}
        <StatItem icon={Redo2} title={c.bankHeading}>
          <Text variant="body" style={font.rowTitle} testID="progress-bank">
            {format(c.bankBody, { due: String(review.dueCount), active: String(review.activeCount), retired: String(review.retiredCount) })}
          </Text>
          {review.dueCount > 0 ? <PillButton label={c.openReview} icon={Redo2} onPress={() => router.navigate(subjectRoute("/csca/review", subject))} testID="progress-review-link" /> : null}
        </StatItem>
      </HubCard>

      <View style={{ gap: 10 }} testID="progress-topics">
        <SectionHeading title={c.topicsHeading} />
        {sections.map((section) => (
          <HubCard key={section.section} style={{ overflow: "hidden" }} testID={`progress-section-${section.section}`}>
            <View style={{ gap: 4, padding: CARD_PAD }}>
              <Text variant="caption" tone="text2" style={font.label}>
                {section.label}
              </Text>
              {section.title ? (
                <Text variant="heading" accessibilityRole="header" style={font.cardTitle}>
                  {section.title}
                </Text>
              ) : null}
              <View style={{ marginTop: 6 }}>
                <TopicStrip states={section.states} />
              </View>
            </View>
            {section.rows.map((row) => (
              <Fragment key={row.topicKey}>
                <Divider />
                <View testID={`progress-topic-${row.topicKey}`} style={{ gap: 6, paddingHorizontal: CARD_PAD, paddingVertical: 12 }}>
                  <Text variant="body" style={[font.rowTitle, { fontSize: 15.5, lineHeight: 21 }]}>
                    {row.title}
                  </Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, rowGap: 2 }}>
                    <StateChip state={row.state} />
                    {row.note ? (
                      <Text variant="secondary" tone="text2" style={font.sub}>
                        {row.note}
                      </Text>
                    ) : null}
                  </View>
                </View>
              </Fragment>
            ))}
          </HubCard>
        ))}
      </View>

      <View style={{ gap: 10 }} testID="progress-history">
        <SectionHeading title={c.testsHistoryHeading} count={history.length > 0 ? history.length : null} />
        <HubCard style={{ overflow: "hidden" }}>
          {history.length === 0 ? (
            <Text variant="secondary" tone="text2" style={{ padding: CARD_PAD }}>
              {c.testsHistoryEmpty}
            </Text>
          ) : (
            history.map((row, index) => (
              <Fragment key={row.attemptId}>
                {index > 0 ? <RowLine /> : null}
                {/* Строка ведёт к разбору попытки (шеврон); у теста, которого нет в списке главной, вести некуда. */}
                <Pressable
                  accessibilityRole="link"
                  accessibilityHint={row.formId ? c.testOpenResult : undefined}
                  disabled={!row.formId}
                  onPress={() => row.formId && router.navigate({ pathname: "/csca/test/[formId]", params: { formId: row.formId, attempt: row.attemptId, ...subjectParams(subject) } })}
                  testID={`history-${row.attemptId}`}
                  style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, minHeight: Math.max(MIN_TARGET, 64), paddingHorizontal: CARD_PAD, paddingVertical: 10, backgroundColor: pressed ? tokens.bg : undefined })}
                >
                  <IconTile icon={Timer} size={40} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text variant="body" style={font.rowTitle}>
                      {row.title} · {row.result}
                    </Text>
                    <Text variant="secondary" tone="text2" style={font.sub}>
                      {row.date} · {row.how}
                    </Text>
                  </View>
                  {row.formId ? <Chevron /> : null}
                </Pressable>
              </Fragment>
            ))
          )}
        </HubCard>
        {/* Оговорка о честности остаётся на виду. */}
        <Text variant="caption" tone="text2" style={{ paddingHorizontal: 4 }} testID="progress-caption">
          {c.resultCaption}
        </Text>
      </View>
    </StackPage>
  );
}
