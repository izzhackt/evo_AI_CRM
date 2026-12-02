// Результат теста как на сайте (`components/portal/tests/AssessmentResults.tsx`): сводка, темы английского с разбором по заданиям
// (раскрываются по одному), восемь шкал интересов по убыванию с пояснениями, профессии для исследования со всеми деталями и
// источником, «Как читать результат и его ограничения». Содержание (метаданные, разборы, профессии, ограничения) приходит от
// сервера со своей локалью и не переводится, подписи интерфейса - словарь `tests` (RU и KY).
// Названия шкал для кыргызского остаются из словаря приложения (решение владельца 25.11, D12): содержание у сервера только русское.
// Новый вид (30.11.2026): сводка карточкой с чипом «Завершён» и крупным счётом, темы, шкалы, разбор и профессии - строками в одной
// карточке через линию (`RowGroup`), полосы цветом текста, а не красным. Поясняющих строк сайта (вводная карты интересов, о шкалах,
// о повторе теста) нет: на экране заголовки, данные и кнопки (замечание владельца 01.12.2026); оговорки «не сертификат» и «не научный
// прогноз» остаются.
import { router } from "expo-router";
import { useEffect, type ReactNode } from "react";
import { Linking, View } from "react-native";

import type { AssessmentAttempt, AssessmentProfession, OrvisScale } from "@web/lib/student-assessment-contract";

import { StatusChip } from "@/features/hub/controls";
import { HubCard, SectionHeading, font } from "@/features/hub/parts";
import { Disclosure } from "@/features/learning/tests/Disclosure";
import { BUTTON_SHAPE, RowGroup, ShareBar } from "@/features/learning/tests/look";
import { useLang } from "@/i18n/LangProvider";
import type { PortalStrings } from "@/i18n";
import { useTheme } from "@/theme/ThemeProvider";
import { announce } from "@/ui/a11y";
import { Button } from "@/ui/Button";
import { InlineAlert } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

type TestsStrings = PortalStrings<"tests">;

/** Тема английского: известные темы словаря; чужое название темы остаётся как есть. */
function topicName(topic: string, s: TestsStrings): string | null {
  return topic === "grammar" || topic === "vocabulary" || topic === "reading" ? s[`topic.${topic}`] : null;
}

/** Строка с полосой (тема, шкала): название слева, значение справа (на узком экране - строкой ниже), под ними полоса и подписи. */
function ShareRow({ name, value, share, label, children, testID }: { name: string; value: string; share: number; label: string; children?: ReactNode; testID: string }) {
  return (
    <View testID={testID} style={{ padding: 16, gap: 8 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "baseline", columnGap: 16, rowGap: 2 }}>
        <Text variant="body" style={[font.rowTitle, { flexShrink: 1 }]}>
          {name}
        </Text>
        <Text variant="secondary" bold style={{ fontVariant: ["tabular-nums"] }}>
          {value}
        </Text>
      </View>
      {/* Заливка полосы - `bar-<строка>`, а не `<строка>-bar`: поиск строк шкал по началу `scale-` её не цепляет. */}
      <ShareBar share={share} label={label} fillTestID={`bar-${testID}`} />
      {children}
    </View>
  );
}

function Link({ label, url }: { label: string; url: string }) {
  return (
    <Text variant="caption" tone="text2" accessibilityRole="link" onPress={() => void Linking.openURL(url).catch(() => undefined)} style={{ textDecorationLine: "underline" }}>
      {label}
    </Text>
  );
}

/** Профессия: что делают за день, навыки, учебные направления, путь, пробное задание, редакционная пометка и источник с лицензией. */
function ProfessionRow({ profession, s }: { profession: AssessmentProfession; s: TestsStrings }) {
  const { tokens } = useTheme();
  const { format } = useLang();
  const source = profession.source;
  return (
    <Disclosure title={profession.title} variant="row" testID={`profession-${profession.id}`}>
      <Text variant="secondary" tone="text2">
        {profession.summary}
      </Text>
      <View style={{ gap: 6 }}>
        <Text variant="secondary" bold>
          {s.professionDay}
        </Text>
        {profession.tasks.map((task, i) => (
          <Text key={i} variant="secondary" tone="text2">
            • {task}
          </Text>
        ))}
      </View>
      <Text variant="secondary" tone="text2">
        <Text variant="secondary" bold>
          {s.professionSkills}
        </Text>
        {profession.skills.join(" · ")}
      </Text>
      <Text variant="secondary" tone="text2">
        <Text variant="secondary" bold>
          {s.professionStudy}
        </Text>
        {profession.studyDirections.join(" · ")}
      </Text>
      {profession.careerPath?.length ? (
        <Text variant="secondary" tone="text2">
          <Text variant="secondary" bold>
            {s.professionPath}
          </Text>
          {profession.careerPath.join(" → ")}
        </Text>
      ) : null}
      <View style={{ padding: 12, borderRadius: 12, backgroundColor: tokens.bg }}>
        <Text variant="secondary" tone="text2">
          <Text variant="secondary" bold>
            {s.professionTry}
          </Text>
          {profession.tryActivity}
        </Text>
      </View>
      <Text variant="caption" tone="text2">
        {profession.editorialNote}
      </Text>
      <Text variant="caption" tone="text2">
        {s.professionSourceLead} <Link label={format(s.professionSourceProfile, { id: source.occupationId })} url={source.url} />, {source.version};{" "}
        <Link label={source.license} url={source.licenseUrl} />. {format(s.professionSourceChecked, { date: source.retrievedOn })}
      </Text>
    </Disclosure>
  );
}

export function AssessmentResult({ attempt, onRestart, back = null }: { attempt: AssessmentAttempt; onRestart: () => void; /** Куда ведёт нижняя кнопка, если не в «Все тесты»: тест открыт с «Профессий» (`exit.ts`). */ back?: Readonly<{ label: string; onPress: () => void }> | null }) {
  const { lang, t, format } = useLang();
  const { tokens } = useTheme();
  const s = t("tests");
  const result = attempt.result;
  const english = result?.english;
  const orvis = result?.orvis;
  const title = english ? format(s.resultScore, { correct: String(english.correctCount), total: String(english.totalCount) }) : s.resultCareerTitle;
  // Веб переводит фокус на заголовок результата: читалка называет его без поиска по экрану.
  useEffect(() => announce(result ? title : ""), [result, title]);
  if (!result) return <InlineAlert message={s["error.invalid"]} />;
  const meta = result.metadata;
  const questionsById = Object.fromEntries(attempt.questions.map((q) => [q.id, q]));
  const scales = orvis ? [...orvis.scales].sort((a, b) => b.mean - a.mean) : [];
  const preferred = meta.professions?.filter((p) => p.scaleIds.some((id) => orvis?.topScales.includes(id))) ?? [];
  const other = meta.professions?.filter((p) => !preferred.includes(p)) ?? [];
  // Решение D12: у кыргызского ученика остаются названия шкал приложения, у русского - названия из содержания, как на сайте.
  const scaleName = (id: OrvisScale) => s[`scale.${id}`];
  const scaleLabel = (id: OrvisScale) => (lang === "ky" ? scaleName(id) : (meta.scales?.find((m) => m.id === id)?.label ?? scaleName(id)));
  return (
    <View style={{ gap: 16 }} testID="assessment-result">
      <HubCard style={{ padding: 16, gap: 10 }} testID="result-summary">
        <View style={{ alignItems: "flex-start" }}>
          <StatusChip label={s.resultCompleted} tone="ok" />
        </View>
        {/* Счёт английского - крупное число, как отсчёт на «Учёбе»; у профориентации заголовок карты интересов. */}
        <Text variant="display" accessibilityRole="header" testID="result-score" style={english ? font.big : { fontSize: 26, lineHeight: 32 }}>
          {title}
        </Text>
        {english?.band ? (
          <Text variant="body" style={font.rowTitle} testID="result-band">
            {meta.bands?.find((b) => b.id === english.band)?.label ?? s.resultBandFallback}
          </Text>
        ) : null}
        {english ? <Text variant="secondary">{s.resultEnglishLead}</Text> : null}
        <Text variant="secondary" tone="text2" style={font.sub}>
          {s.resultSavedNote}
        </Text>
      </HubCard>

      {english ? (
        <>
          <View style={{ gap: 10 }}>
            <SectionHeading title={s.topicsHeading} />
            <RowGroup>
              {english.topics.map((topic) => {
                const name = topicName(topic.topic, s) ?? topic.topic;
                const ratio = topic.totalCount ? topic.correctCount / topic.totalCount : 0;
                const recommendation = meta.recommendations?.[topic.topic as "grammar" | "vocabulary" | "reading"];
                return (
                  <ShareRow
                    key={topic.topic}
                    testID={`topic-${topic.topic}`}
                    name={name}
                    value={format(s.topicShare, { correct: String(topic.correctCount), total: String(topic.totalCount) })}
                    share={ratio}
                    label={format(s.topicMeterAria, { topic: name, correct: String(topic.correctCount), total: String(topic.totalCount) })}
                  >
                    <Text variant="secondary" tone="text2" style={font.sub}>
                      {topic.totalCount < 4 ? s.topicFewTasks : ratio >= 0.75 ? s.topicStrong : s.topicPractice}
                    </Text>
                    {recommendation ? <Text variant="secondary">{recommendation}</Text> : null}
                  </ShareRow>
                );
              })}
            </RowGroup>
          </View>
          <View style={{ gap: 10 }}>
            <SectionHeading title={s.reviewSectionHeading} />
            <RowGroup>
              {english.feedback.map((f, i) => {
                const question = questionsById[f.questionId];
                const skill = meta.blueprint?.find((b) => b.questionId === f.questionId)?.skill;
                const label = (skill && meta.skillLabels?.[skill]) || topicName(f.topic, s) || s.feedbackFallbackTopic;
                const optionLabel = (id: string) => question?.options.find((o) => o.id === id)?.label;
                return (
                  <Disclosure key={f.questionId} variant="row" title={`${i + 1}. ${f.correct ? s.feedbackCorrect : s.feedbackNeedsReview} — ${label}`} testID={`feedback-${i + 1}`}>
                    {question?.passage ? (
                      <View style={{ padding: 12, borderRadius: 12, backgroundColor: tokens.bg }}>
                        <Text variant="secondary" accessibilityLanguage="en">
                          {question.passage}
                        </Text>
                      </View>
                    ) : null}
                    <Text variant="secondary" bold accessibilityLanguage="en">
                      {question?.prompt}
                    </Text>
                    <Text variant="secondary">
                      {s.yourAnswer}{" "}
                      <Text variant="secondary" accessibilityLanguage="en">
                        {optionLabel(f.selectedOptionId)}
                      </Text>
                    </Text>
                    <Text variant="secondary">
                      {s.correctAnswer}{" "}
                      <Text variant="secondary" accessibilityLanguage="en">
                        {optionLabel(f.correctOptionId)}
                      </Text>
                    </Text>
                    <Text variant="secondary" tone="text2">
                      {f.explanation}
                    </Text>
                  </Disclosure>
                );
              })}
            </RowGroup>
          </View>
        </>
      ) : null}

      {orvis ? (
        <>
          <View style={{ gap: 10 }}>
            <SectionHeading title={s.scalesHeading} />
            <RowGroup>
              {scales.map((sc) => {
                const mean = sc.mean.toFixed(2);
                const description = meta.scales?.find((m) => m.id === sc.scale)?.description;
                return (
                  <ShareRow
                    key={sc.scale}
                    testID={`scale-${sc.scale}`}
                    name={scaleLabel(sc.scale)}
                    value={format(s.scaleShare, { mean })}
                    share={(sc.mean - 1) / 4}
                    label={format(s.scaleMeterAria, { scale: scaleName(sc.scale), mean })}
                  >
                    {description ? (
                      <Text variant="secondary" tone="text2" style={font.sub}>
                        {description}
                      </Text>
                    ) : null}
                  </ShareRow>
                );
              })}
            </RowGroup>
          </View>
          {meta.professions && meta.professions.length > 0 ? (
            <View style={{ gap: 10 }}>
              <SectionHeading title={s.professionsHeading} />
              <Text variant="secondary" tone="text2" style={font.sub}>
                {s.professionsNote}
              </Text>
              {meta.professionAttribution ? (
                <Text variant="caption" tone="text2">
                  {meta.professionAttribution}
                </Text>
              ) : null}
              <RowGroup>
                {preferred.map((p) => (
                  <ProfessionRow key={p.id} profession={p} s={s} />
                ))}
              </RowGroup>
              {other.length > 0 ? (
                <Disclosure title={s.showOtherProfessions} variant="link" testID="other-professions">
                  <RowGroup>
                    {other.map((p) => (
                      <ProfessionRow key={p.id} profession={p} s={s} />
                    ))}
                  </RowGroup>
                </Disclosure>
              ) : null}
            </View>
          ) : null}
        </>
      ) : null}

      <Disclosure title={s.limitationsSummary} testID="limitations">
        {meta.limitations.map((line, i) => (
          <Text key={i} variant="secondary" tone="text2">
            • {line}
          </Text>
        ))}
      </Disclosure>
      <View style={{ gap: 10 }}>
        <Button variant="ghost" label={s.cardRetake} onPress={onRestart} style={BUTTON_SHAPE} testID="assessment-restart" />
        {/* К каталогу, а не новый каталог поверх теста: из другого раздела тест в стеке «Тестов» единственный (см. `exit.ts`). */}
        <Button variant="ghost" label={back?.label ?? s.backToTests} onPress={back?.onPress ?? (() => router.dismissTo("/tests"))} style={BUTTON_SHAPE} testID="assessment-back-to-tests" />
      </View>
    </View>
  );
}
