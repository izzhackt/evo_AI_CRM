// «Тесты»: каталог (английский 36 заданий) и история попыток (как веб /portal/tests, но без профориентации: тест интересов ORVIS в
// приложении только в «Профессиях», замечание владельца 02.12.2026, «да, исправь это» 03.12; на сайте он в списке остаётся).
// Новый вид приложения («Живой EVO», 30.11.2026): строка «‹ Учёба» к оглавлению вкладки и крупный заголовок, у каждого теста карточка
// без рамки (значок как у строки теста на «Учёбе», название, состояние чипом, описание, у начатого полоса ответов), кнопка главного
// действия и строка второго (у начатого после завершённого - «Открыть результат», у завершённого - «Пройти заново»), как карточка
// модуля «Английского». Красная кнопка на экране одна (правило `hub/controls`; дизайн-проверка #1634, P3-1): у теста, который студенту
// делать дальше, - начатого («Продолжить»), а если начатых нет, первого не начатого («Начать»); у остальных то же действие серой
// пилюлей, как на «Учёбе». Когда все тесты завершены, красная у первого («Открыть результат»). «История» - заголовок со счётчиком и
// строки-переходы к результату попытки; без завершённых
// попыток раздела нет. Новая попытка не заменяет прошлый результат, но поясняющих строк сайта («Новая попытка не заменяет…», «Можно
// прерваться…», «Здесь появятся завершённые попытки», «Когда проверенные задания будут опубликованы…») нет: на экране заголовки,
// данные и кнопки (замечание владельца 01.12.2026).
import { router } from "expo-router";
import { FileText, ListChecks, RotateCcw, type LucideIcon } from "lucide-react-native";
import { Fragment } from "react";
import { View } from "react-native";

import type { AssessmentCatalog, StudentAssessmentKey } from "@web/lib/student-assessment-contract";

import { loadErrorKey, useRefetchOnFocus } from "@/api/queries";
import { PrimaryButton, StatusChip } from "@/features/hub/controls";
import { SectionBackRow } from "@/features/hub/SectionBackRow";
import { HubCard, HubTitle, IconTile, ListRow, ProgressLine, RowLine, SectionHeading, font } from "@/features/hub/parts";
import { PillButton } from "@/features/learning/csca/parts";
import { visibleCatalog } from "@/features/learning/tests/catalog-visibility";
import { assessmentDateLabel } from "@/features/learning/tests/dates";
import { testIcon } from "@/features/learning/tests/look";
import { useAssessmentCatalog } from "@/features/learning/tests/queries";
import { usePullRefresh } from "@/features/universities/use-pull-refresh";
import { useLang } from "@/i18n/LangProvider";
import { CardSkeleton, EmptyBlock, InlineAlert } from "@/ui/CardParts";
import { EnterItem } from "@/ui/motion";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

export function openAssessment(key: StudentAssessmentKey, attempt?: string) {
  router.navigate({ pathname: "/tests/[key]", params: attempt ? { key, attempt } : { key } });
}

/** Подпись строки для читалки: части через «. », но без второй точки после сокращения («9 нояб. 2026 г. Открыть результат»). */
function spokenRow(parts: readonly (string | null)[]): string {
  return parts.filter((part): part is string => Boolean(part)).reduce((line, part) => (line === "" ? part : `${line}${line.endsWith(".") ? "" : "."} ${part}`), "");
}

type Instrument = AssessmentCatalog["instruments"][number];
type Attempt = AssessmentCatalog["attempts"][number];
type Action = Readonly<{ label: string; open: () => void; testID: string }>;

/** Начатая попытка теста, если она есть среди попыток каталога. */
function draftOf(instrument: Instrument, attempts: readonly Attempt[]): Attempt | null {
  return instrument.draftAttemptId ? (attempts.find((a) => a.attemptId === instrument.draftAttemptId) ?? null) : null;
}

/**
 * Какому тесту отдать единственную красную кнопку: начатому («Продолжить»), а если начатых нет, первому не начатому («Начать»);
 * когда все завершены, первому («Открыть результат»). Порядок - порядок каталога.
 */
function primaryTestKey(instruments: readonly Instrument[], attempts: readonly Attempt[]): string | null {
  const next = instruments.find((i) => draftOf(i, attempts) !== null) ?? instruments.find((i) => i.latestCompletedAttemptId === null);
  return (next ?? instruments[0])?.instrumentKey ?? null;
}

function TestCard({ instrument, attempts, index, primary }: { instrument: Instrument; attempts: readonly Attempt[]; index: number; primary: boolean }) {
  const { t, format } = useLang();
  const s = t("tests");
  const key = instrument.instrumentKey;
  const completed = instrument.latestCompletedAttemptId;
  const draft = draftOf(instrument, attempts);
  const status = draft ? format(s.cardDraft, { answered: String(draft.answeredCount), total: String(draft.questionCount) }) : completed ? s.cardCompleted : s.cardNew;
  // Главное действие теста: начатый продолжают, завершённый открывают результатом, новый начинают. Красная она только у `primary`
  // (один тест на экран), у остальных серая пилюля. Второе действие - строкой ниже.
  const result: Action | null = completed ? { label: s.cardOpenResult, open: () => openAssessment(key, completed), testID: `assessment-result-${key}` } : null;
  const start: Action = { label: completed ? s.cardRetake : s.cardStart, open: () => openAssessment(key), testID: `assessment-start-${key}` };
  const main: Action = draft ? { label: s.cardContinue, open: () => openAssessment(key), testID: `assessment-continue-${key}` } : (result ?? start);
  const second: (Action & { icon: LucideIcon }) | null = draft ? (result ? { ...result, icon: FileText } : null) : result ? { ...start, icon: RotateCcw } : null;
  return (
    <EnterItem index={index}>
      <HubCard testID={`tests-card-${key}`} style={{ paddingTop: 16, paddingHorizontal: 16, paddingBottom: second ? 4 : 16, gap: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <IconTile icon={testIcon(key)} />
          {/* Чип под названием, а не рядом: на экране 320 pt и при крупном шрифте название не рвётся посередине слова. */}
          <View style={{ flex: 1, gap: 6, alignItems: "flex-start" }}>
            <Text variant="heading" accessibilityRole="header" style={font.cardTitle}>
              {instrument.metadata.title}
            </Text>
            <StatusChip label={status} tone={completed && !draft ? "ok" : "neutral"} testID={`tests-state-${key}`} />
          </View>
        </View>
        <Text variant="secondary" tone="text2" style={font.sub}>
          {instrument.metadata.description}
        </Text>
        {draft ? (
          <ProgressLine done={draft.answeredCount} total={draft.questionCount} label={format(s.progressAria, { count: String(draft.answeredCount), total: String(draft.questionCount) })} testID={`tests-progress-${key}`} />
        ) : null}
        {primary ? (
          <PrimaryButton label={main.label} onPress={main.open} testID={main.testID} style={{ marginTop: 4 }} />
        ) : (
          <PillButton label={main.label} onPress={main.open} testID={main.testID} style={{ marginTop: 4 }} />
        )}
        {second ? (
          <View>
            <RowLine inset={0} />
            <ListRow icon={second.icon} title={second.label} inset={0} onPress={second.open} testID={second.testID} />
          </View>
        ) : null}
      </HubCard>
    </EnterItem>
  );
}

/**
 * Завершённые попытки: заголовок со счётчиком и строка на попытку (название теста и дата), нажатие открывает её результат. Пока
 * завершённых нет, раздела нет: строки сайта «Здесь появятся завершённые попытки» на экране не нужно (замечание владельца 01.12.2026).
 */
function History({ attempts, index }: { attempts: readonly Attempt[]; index: number }) {
  const { lang, t } = useLang();
  const s = t("tests");
  const done = attempts.filter((a) => a.status === "completed");
  if (done.length === 0) return null;
  return (
    <EnterItem index={index}>
      <View style={{ gap: 10 }} testID="tests-history">
        <SectionHeading title={s.historyHeading} count={done.length} />
        <HubCard style={{ overflow: "hidden" }}>
          {done.map((a, i) => {
            const name = a.instrumentKey === "english36" ? s.historyEnglish : s.historyCareer;
            const date = a.completedAt ? assessmentDateLabel(a.completedAt, lang) : null;
            return (
              <Fragment key={a.attemptId}>
                {i > 0 ? <RowLine /> : null}
                <ListRow
                  icon={testIcon(a.instrumentKey)}
                  title={name}
                  value={date}
                  label={spokenRow([name, date, s.cardOpenResult])}
                  onPress={() => openAssessment(a.instrumentKey, a.attemptId)}
                  testID={`history-${a.attemptId}`}
                />
              </Fragment>
            );
          })}
        </HubCard>
      </View>
    </EnterItem>
  );
}

export function TestsScreen() {
  const { m, t } = useLang();
  const s = t("tests");
  useRefetchOnFocus();
  const catalog = useAssessmentCatalog();
  const { refreshing, pull } = usePullRefresh(catalog.refetch);
  // Профориентации ни карточкой, ни строкой истории здесь нет: она только в «Профессиях» (`tests/catalog-visibility.ts`).
  const data = catalog.data ? visibleCatalog(catalog.data) : undefined;
  const primary = data ? primaryTestKey(data.instruments, data.attempts) : null;
  return (
    <Screen topInset={false} tabBar onRefresh={() => void pull()} refreshing={refreshing}>
      <View style={{ gap: 16 }} testID="tests-screen">
        {/* Назад - к месту, откуда раздел открыли («Учёба», «Главная»), а не по стеку: подпись обещает именно его. Строка ближе к
            заголовку, чем блоки между собой, как в «Профиле». */}
        <View style={{ marginBottom: -10 }}>
          <SectionBackRow section="tests" />
        </View>
        <HubTitle testID="title-tests">{s.title}</HubTitle>
        {!data ? (
          catalog.status === "error" ? (
            <InlineAlert message={m(loadErrorKey(catalog.error))} retryLabel={m("gate.retry")} onRetry={() => void catalog.refetch()} testID="tests-error" />
          ) : (
            <HubCard style={{ padding: 16 }}>
              <CardSkeleton label={m("state.loading")} lines={3} />
            </HubCard>
          )
        ) : data.instruments.length === 0 ? (
          <HubCard style={{ padding: 16 }} testID="tests-empty">
            <EmptyBlock icon={ListChecks} title={s.emptyTitle} />
          </HubCard>
        ) : (
          <>
            {/* Карточки тестов входят по очереди (веб `.pt-tests-grid > :nth-child(-n + 6)`). */}
            {data.instruments.map((instrument, index) => (
              <TestCard key={instrument.instrumentKey} instrument={instrument} attempts={data.attempts} index={index} primary={instrument.instrumentKey === primary} />
            ))}
            <History attempts={data.attempts} index={data.instruments.length} />
          </>
        )}
      </View>
    </Screen>
  );
}
