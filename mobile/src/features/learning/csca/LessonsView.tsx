// Вкладка «Занятия» CSCA (веб: src/components/portal/csca/LessonsView.tsx). Новый вид (01.12.2026, как «Учёба»): карточка
// следующего шага (значок, «Следующий шаг» над названием, строка «вид · минуты · задания», красная кнопка), три строки-перехода
// в одной карточке (темы с полосой, ошибки, ближайший экзамен), тесты на время строками с серой кнопкой и программа по
// модулям (модуль раскрывается, тема одна строка с кнопками урока и практики). Пояснение «почему этот шаг» не рисуется
// (владелец 01.12.2026: заголовки, данные и кнопки); оно остаётся только у шага без кнопки - там слова и есть подсказка, куда
// идти дальше. Описаний тем, «Верно N из M последних» и легенды на экране нет, как и на вебе.
import { router } from "expo-router";
import { BookOpen, CalendarDays, CheckCheck, ListChecks, Redo2, Timer, type LucideIcon } from "lucide-react-native";
import { Fragment, useMemo, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { sessionLabels } from "@web/components/portal/csca/session-labels";
import type { CscaHome, CscaModule } from "@web/lib/portal/csca";

import { PrimaryButton } from "@/features/hub/controls";
import { Chevron, HubCard, IconTile, RowLine, SectionHeading, font } from "@/features/hub/parts";
import { Disclosure } from "@/features/learning/csca/Disclosure";
import {
  nextStepModel,
  programSections,
  statTiles,
  testRowModel,
  type NextStepTarget,
  type ProgramSection,
  type StatTiles,
  type TestRowModel,
} from "@/features/learning/csca/home-model";
import { Meter } from "@/features/learning/csca/Meter";
import { CARD_PAD, Divider, PillButton } from "@/features/learning/csca/parts";
import { StateChip, TopicStrip } from "@/features/learning/csca/StateChip";
import { useLang } from "@/i18n/LangProvider";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

/**
 * Следующий шаг занятий. С якорем (`withAnchor`): шаг открывают и из другой вкладки (карточка CSCA в «Учёбе»), и без якоря урок
 * оказывался в стеке CSCA один - стрелка «CSCA» уводила на прошлую вкладку. С якорем под ним главная CSCA (`anchor: "index"`).
 */
export function openNextStep(target: NextStepTarget) {
  const anchor = { withAnchor: true } as const;
  if (target.kind === "test") router.navigate({ pathname: "/csca/test/[formId]", params: { formId: target.formId } }, anchor);
  else if (target.kind === "lesson") router.navigate({ pathname: "/csca/lesson/[lessonId]", params: { lessonId: target.lessonId } }, anchor);
  else router.navigate("/csca/review", anchor);
}

/** Значок шага по его виду; шаг без кнопки («Опубликованные уроки пройдены») - двойная галочка. */
const STEP_ICON: Readonly<Record<NextStepTarget["kind"], LucideIcon>> = { test: Timer, lesson: BookOpen, review: Redo2 };

/** Строка значков шага («Практика · 5 мин · Заданий: 3»): каждое слово отдельным текстом, перенос только между ними. */
function MetaLine({ entries, testID }: { entries: readonly string[]; testID: string }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 6, rowGap: 2 }} testID={testID}>
      {entries.map((entry, index) => (
        <Fragment key={`${index}-${entry}`}>
          {index > 0 ? (
            <Text variant="secondary" tone="text2" style={font.sub} importantForAccessibility="no" accessibilityElementsHidden>
              ·
            </Text>
          ) : null}
          <Text variant="secondary" tone="text2" style={font.sub}>
            {entry}
          </Text>
        </Fragment>
      ))}
    </View>
  );
}

function NextStepCard({ home }: { home: CscaHome }) {
  const { lang, t } = useLang();
  const c = t("csca");
  const model = nextStepModel(home, lang, c);
  const action = model.action;
  return (
    <HubCard testID="next-step" style={{ padding: CARD_PAD, gap: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <IconTile icon={action ? STEP_ICON[action.target.kind] : CheckCheck} />
        {/* Читалка слышит заголовок одной фразой «Следующий шаг: название», как на вебе. */}
        <View accessible accessibilityRole="header" accessibilityLabel={`${c.nextStepLabel}: ${model.title}`} testID="next-step-title" style={{ flex: 1, gap: 2 }}>
          <Text variant="caption" tone="text2" style={font.label}>
            {c.nextStepLabel}
          </Text>
          <Text variant="heading" style={font.cardTitle}>
            {model.title}
          </Text>
        </View>
      </View>
      {model.meta.length > 0 ? <MetaLine entries={model.meta} testID="next-step-meta" /> : null}
      {/* `why` есть в модели, намеренно не рисуется у шага с кнопкой (владелец 01.12.2026); без кнопки это подсказка, куда идти. */}
      {action ? (
        <PrimaryButton label={action.label} onPress={() => openNextStep(action.target)} testID="next-step-action" />
      ) : (
        <Text variant="secondary" tone="text2" style={font.sub} testID="next-step-why">
          {model.why}
        </Text>
      )}
    </HubCard>
  );
}

/** Строка-переход со сводкой: значок, название и число справа, подпись под ними, шеврон. Вся строка - кнопка. */
function StatRow({ icon, title, value, note, label, hint, onPress, testID, children }: { icon: LucideIcon; title: string; value: string | null; note: string; label: string; hint: string; onPress: () => void; testID: string; children?: ReactNode }) {
  const { tokens } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64, paddingHorizontal: CARD_PAD, paddingVertical: 12, backgroundColor: pressed ? tokens.bg : undefined })}
    >
      <IconTile icon={icon} size={40} />
      <View style={{ flex: 1, gap: 4 }}>
        {/* Число справа от названия, а когда рядом не помещается (экран 320 pt, крупный шрифт) - строкой под ним. */}
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", columnGap: 12, rowGap: 2 }}>
          <Text variant="body" style={[font.rowTitle, { flexShrink: 1 }]}>
            {title}
          </Text>
          {value ? (
            <Text variant="body" style={[font.rowTitle, { fontVariant: ["tabular-nums"] }]} testID={`${testID}-value`}>
              {value}
            </Text>
          ) : null}
        </View>
        <Text variant="secondary" tone="text2" style={font.sub}>
          {note}
        </Text>
        {children}
      </View>
      <Chevron />
    </Pressable>
  );
}

/**
 * Три строки под следующим шагом, каждая ведёт в свой раздел: темы (прогресс), ошибки к повторению, ближайший экзамен
 * (календарь сессий во вкладке «Об экзамене»).
 */
function Tiles({ home, onOpenExam }: { home: CscaHome; onOpenExam: () => void }) {
  const { lang, t } = useLang();
  const c = t("csca");
  const labels = useMemo(() => sessionLabels(home.sessions, lang, c, { serverNow: home.serverNow, today: home.today }), [home.sessions, home.serverNow, home.today, lang, c]);
  const tiles: StatTiles = statTiles(home, labels, lang, c);
  const exam = tiles.exam;
  const examValue = exam.kind === "days" ? `${exam.value} ${exam.unit}` : exam.kind === "today" ? exam.value : null;
  return (
    <HubCard testID="csca-tiles" style={{ overflow: "hidden" }}>
      <StatRow
        icon={ListChecks}
        title={c["tile.topics"]}
        value={`${tiles.topics.done} / ${tiles.topics.total}`}
        note={c["tile.topicsNote"]}
        label={`${c["tile.topics"]}: ${tiles.topics.done} / ${tiles.topics.total}. ${c["tile.topicsNote"]}`}
        hint={c.progressTitle}
        onPress={() => router.navigate("/csca/progress")}
        testID="tile-topics"
      >
        <View style={{ marginTop: 4 }}>
          <Meter ratio={tiles.topics.ratio} />
        </View>
      </StatRow>
      <RowLine />
      <StatRow
        icon={Redo2}
        title={c.reviewHeading}
        value={String(tiles.review.due)}
        note={c["tile.reviewNote"]}
        label={`${c.reviewHeading}: ${tiles.review.due}. ${c["tile.reviewNote"]}`}
        hint={c.reviewTitle}
        onPress={() => router.navigate("/csca/review")}
        testID="tile-review"
      />
      <RowLine />
      <StatRow
        icon={CalendarDays}
        title={c["tile.exam"]}
        value={examValue}
        note={exam.note}
        label={exam.kind === "none" ? `${c["tile.exam"]}. ${exam.note}` : `${c["tile.exam"]}: ${exam.value}${exam.kind === "days" ? ` ${exam.unit}` : ""}. ${exam.note}`}
        hint={c.sessionsHeading}
        onPress={onOpenExam}
        testID="tile-exam"
      />
    </HubCard>
  );
}

/**
 * Тест на время: название, «Заданий: N · M мин», ссылка на разбор прошлой попытки и под ними серая кнопка («Начать»,
 * «Продолжить»). Кнопка всегда строкой ниже, а не справа: «Пройти ещё раз» рядом с названием не помещается уже на 393 pt,
 * и строки тестов выглядели бы по-разному.
 */
function TestRow({ row }: { row: TestRowModel }) {
  const last = row.last;
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12, paddingHorizontal: CARD_PAD, paddingVertical: 14 }} testID={`test-row-${row.formKey}`}>
      <IconTile icon={Timer} size={40} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="body" style={font.rowTitle}>
          {row.title}
        </Text>
        <Text variant="secondary" tone="text2" style={font.sub}>
          {row.meta}
        </Text>
        {last ? (
          <Pressable
            accessibilityRole="link"
            onPress={() => router.navigate({ pathname: "/csca/test/[formId]", params: { formId: row.formId, attempt: last.attemptId } })}
            testID={`test-last-${row.formKey}`}
            style={{ minHeight: MIN_TARGET, justifyContent: "center", alignSelf: "flex-start" }}
          >
            <Text variant="secondary" style={[font.sub, { fontFamily: sansFont("semibold"), textDecorationLine: "underline" }]}>
              {last.label}
            </Text>
          </Pressable>
        ) : null}
        <View style={{ marginTop: last ? 2 : 10 }}>
          <PillButton label={row.actionLabel} onPress={() => router.navigate({ pathname: "/csca/test/[formId]", params: { formId: row.formId } })} testID={`test-open-${row.formKey}`} />
        </View>
      </View>
    </View>
  );
}

function TestsPanel({ home }: { home: CscaHome }) {
  const { lang, t } = useLang();
  const c = t("csca");
  return (
    <View style={{ gap: 10 }} testID="csca-tests">
      <SectionHeading title={c.testsHeading} count={home.tests.length} />
      <HubCard style={{ overflow: "hidden" }}>
        {home.tests.map((test, index) => (
          <Fragment key={test.formId}>
            {index > 0 ? <RowLine /> : null}
            <TestRow row={testRowModel(test, lang, c)} />
          </Fragment>
        ))}
      </HubCard>
    </View>
  );
}

/** Тема одна строка: название, слово состояния, по серой кнопке на урок и практику (вид, минуты, «Пройден»). */
function TopicRow({ entry }: { entry: ProgramSection["rich"][number] }) {
  return (
    <View testID={`topic-${entry.topic.topicKey}`} style={{ gap: 10, paddingHorizontal: CARD_PAD, paddingVertical: 14 }}>
      <View style={{ gap: 4 }}>
        <Text variant="body" style={[font.rowTitle, { fontSize: 15.5, lineHeight: 21 }]}>
          {entry.title}
        </Text>
        <StateChip state={entry.topic.state} />
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {entry.lessons.map((lesson) => (
          <PillButton key={lesson.lessonId} onPress={() => router.navigate({ pathname: "/csca/lesson/[lessonId]", params: { lessonId: lesson.lessonId } })} testID={`lesson-${lesson.lessonKey}`}>
            <Text variant="secondary" style={{ fontFamily: sansFont("semibold"), fontSize: 14, lineHeight: 18 }}>
              {lesson.kindLabel}
            </Text>
            <Text variant="secondary" tone={lesson.done ? "ok" : "text2"} style={{ fontFamily: sansFont("medium"), fontSize: 14, lineHeight: 18 }}>
              {lesson.meta}
            </Text>
          </PillButton>
        ))}
      </View>
    </View>
  );
}

function QuietTopics({ section }: { section: ProgramSection }) {
  const { t, format } = useLang();
  const c = t("csca");
  if (section.quiet.length === 0) return null;
  return (
    <>
      <Divider />
      <Disclosure
        testID={`quiet-${section.section}`}
        headerTestID={`quiet-toggle-${section.section}`}
        headerStyle={{ paddingHorizontal: CARD_PAD }}
        header={
          <Text variant="secondary" tone="text2" style={[font.sub, { fontFamily: sansFont("semibold") }]}>
            {format(c.quietTopics, { count: String(section.quiet.length) })}
          </Text>
        }
      >
        <View style={{ paddingHorizontal: CARD_PAD, paddingBottom: 8 }}>
          {section.quiet.map(({ topic, title }) => (
            <View key={topic.topicKey} testID={`topic-${topic.topicKey}`} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: 12, rowGap: 4, paddingVertical: 8 }}>
              <Text variant="secondary" style={{ flexShrink: 1 }}>
                {title}
              </Text>
              {topic.state !== "not_started" ? <StateChip state={topic.state} /> : null}
            </View>
          ))}
        </View>
      </Disclosure>
    </>
  );
}

function ModulePanel({ section }: { section: ProgramSection }) {
  return (
    <HubCard testID={`module-${section.section}`} style={{ overflow: "hidden" }}>
      <Disclosure
        defaultOpen={section.initiallyOpen}
        minHeight={64}
        headerStyle={{ paddingHorizontal: CARD_PAD, paddingVertical: 14 }}
        headerTestID={`module-toggle-${section.section}`}
        header={
          <View style={{ gap: 4 }}>
            <Text variant="caption" tone="text2" style={font.label}>
              {section.label}
            </Text>
            <Text variant="body" style={font.rowTitle}>
              {section.title}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, rowGap: 6, marginTop: 4 }}>
              <Text variant="secondary" tone="text2" style={font.sub}>
                {section.doneLabel}
              </Text>
              <TopicStrip states={section.states} />
            </View>
          </View>
        }
      >
        <Divider inset={0} />
        {section.rich.map((entry, index) => (
          <Fragment key={entry.topic.topicKey}>
            {index > 0 ? <Divider /> : null}
            <TopicRow entry={entry} />
          </Fragment>
        ))}
        <QuietTopics section={section} />
      </Disclosure>
    </HubCard>
  );
}

/** Программа по модулям: открыт тот, где следующий шаг; темы без уроков одной строкой внутри модуля. */
function Program({ home, track }: { home: CscaHome; track: CscaModule }) {
  const { lang, t } = useLang();
  const c = t("csca");
  const sections = programSections(home, track, lang, c);
  return (
    <View style={{ gap: 10 }} testID="csca-program">
      <SectionHeading title={c.topicsHeading} />
      {sections.map((section) => (
        <ModulePanel key={section.section} section={section} />
      ))}
    </View>
  );
}

export function LessonsView({ home, track, onOpenExam }: { home: CscaHome; track: CscaModule; onOpenExam: () => void }) {
  return (
    <View style={{ gap: 16 }} testID="csca-lessons">
      <NextStepCard home={home} />
      <Tiles home={home} onOpenExam={onOpenExam} />
      {home.tests.length > 0 ? <TestsPanel home={home} /> : null}
      <Program home={home} track={track} />
    </View>
  );
}
