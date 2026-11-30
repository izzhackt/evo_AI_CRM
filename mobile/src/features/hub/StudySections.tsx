// Секции «Английский» и «Тесты» на «Учёбе» (новый вид, 30.11.2026). Строка английского ведёт в раздел и показывает пройденные
// уроки всех модулей; тесты - по строке на тест из каталога «Тестов» с состоянием и одним действием (вся строка - кнопка).
import { router } from "expo-router";
import { Compass, Languages, ListChecks, SpellCheck, type LucideIcon } from "lucide-react-native";
import { View } from "react-native";

import { loadErrorKey } from "@/api/queries";
import { englishTotals, studyTestRows, type StudyTestRow } from "@/features/hub/study-model";
import { Pill } from "@/features/hub/controls";
import { Chevron, IconTile, NavCard, ProgressLine, SectionHeading, font } from "@/features/hub/parts";
import { useEnglishModules } from "@/features/learning/queries-english";
import { openAssessment } from "@/features/learning/tests/TestsScreen";
import { useAssessmentCatalog } from "@/features/learning/tests/queries";
import { useLang } from "@/i18n/LangProvider";
import { CardSkeleton, InlineAlert, Skeleton } from "@/ui/CardParts";
import { EnterItem } from "@/ui/motion";
import { Text } from "@/ui/Text";

export function EnglishStudySection({ index }: { index: number }) {
  const { shell, m, t, format } = useLang();
  const modules = useEnglishModules();
  const totals = modules.data && modules.data.length > 0 ? englishTotals(modules.data) : null;
  const title = m("shell.studyEnglishLessons");
  const progress = totals ? format(t("english").progress, { done: String(totals.done), total: String(totals.total) }) : null;
  return (
    <EnterItem index={index}>
      <View style={{ gap: 10 }}>
        <SectionHeading title={shell["nav.english"]} />
        {/* Сбой чтения строку не прячет: раздел открывается и сам показывает ошибку с повтором. */}
        <NavCard label={progress ? `${title}. ${progress}` : title} onPress={() => router.navigate("/english")} testID="study-english">
          <IconTile icon={Languages} />
          <View style={{ flex: 1, gap: 6 }}>
            <Text variant="body" style={font.rowTitle}>
              {title}
            </Text>
            {totals && progress ? (
              <>
                <Text variant="secondary" tone="text2" style={font.sub} testID="study-english-progress">
                  {progress}
                </Text>
                <ProgressLine done={totals.done} total={totals.total} label={progress} testID="study-english-bar" />
              </>
            ) : modules.status === "pending" ? (
              <Skeleton height={12} width="70%" />
            ) : null}
          </View>
          <Chevron />
        </NavCard>
      </View>
    </EnterItem>
  );
}

/** Значок теста по ключу: английский - проверка написания, интересы ORVIS - компас; незнакомый - список с галочками. */
const TEST_ICON: Readonly<Record<string, LucideIcon>> = { english36: SpellCheck, orvis92: Compass };

function TestRow({ row }: { row: StudyTestRow }) {
  return (
    <NavCard
      label={`${row.title}. ${row.status}. ${row.action}`}
      onPress={() => (row.attemptId ? openAssessment(row.key, row.attemptId) : openAssessment(row.key))}
      testID={`study-test-${row.key}`}
    >
      <IconTile icon={TEST_ICON[row.key] ?? ListChecks} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="body" style={font.rowTitle} numberOfLines={2}>
          {row.title}
        </Text>
        <Text variant="secondary" tone={row.state === "done" ? "ok" : "text2"} style={font.sub} testID={`study-test-status-${row.key}`}>
          {row.status}
        </Text>
      </View>
      <Pill label={row.action} />
    </NavCard>
  );
}

export function TestsStudySection({ index }: { index: number }) {
  const { m, t } = useLang();
  const s = t("tests");
  const catalog = useAssessmentCatalog();
  const rows = catalog.data ? studyTestRows(catalog.data, s) : null;
  return (
    <EnterItem index={index}>
      <View style={{ gap: 10 }} testID="study-tests">
        <SectionHeading title={s.title} count={rows && rows.length > 0 ? rows.length : null} />
        {!rows ? (
          catalog.status === "error" ? (
            <InlineAlert message={m(loadErrorKey(catalog.error))} retryLabel={m("gate.retry")} onRetry={() => void catalog.refetch()} testID="study-tests-error" />
          ) : (
            <CardSkeleton label={m("state.loading")} lines={2} />
          )
        ) : rows.length === 0 ? (
          <Text variant="secondary" tone="text2" testID="study-tests-empty">
            {s.emptyTitle}
          </Text>
        ) : (
          rows.map((row) => <TestRow key={row.key} row={row} />)
        )}
      </View>
    </EnterItem>
  );
}
