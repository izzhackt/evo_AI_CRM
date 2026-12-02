// Секции «Английский», «Тесты» и «Университеты» на «Учёбе» (новый вид, 30.11.2026). Строка английского ведёт в раздел и показывает
// пройденные уроки всех модулей; тесты - по строке на тест из каталога «Тестов» с состоянием и одним действием (вся строка - кнопка),
// у заголовка - «Все тесты» к странице «Тесты» с историей; профориентации здесь нет (02.12.2026, `study-model.ts`). «Университеты» -
// строка каталога со счётом избранного (замечание шефа 02.12.2026: не в «Ещё», а в «Учёбе»).
import { Landmark, Languages, ListChecks, SpellCheck, type LucideIcon } from "lucide-react-native";
import { View } from "react-native";

import { loadErrorKey, useFavorites } from "@/api/queries";
import { englishTotals, studyTestRows, type StudyTestRow } from "@/features/hub/study-model";
import { Pill } from "@/features/hub/controls";
import { Chevron, IconTile, NavCard, ProgressLine, SectionHeading, font } from "@/features/hub/parts";
import { useEnglishModules } from "@/features/learning/queries-english";
import { useAssessmentCatalog } from "@/features/learning/tests/queries";
import { useLang } from "@/i18n/LangProvider";
import { useOpenSection } from "@/shell/open-section";
import { CardSkeleton, InlineAlert, LinkButton, Skeleton } from "@/ui/CardParts";
import { EnterItem } from "@/ui/motion";
import { Text } from "@/ui/Text";

export function EnglishStudySection({ index }: { index: number }) {
  const { shell, m, t, format } = useLang();
  // Раздел с начала: урок, оставшийся в стеке «Английского» с прошлого раза, не встаёт под список (`shell/open-section.ts`).
  const openSection = useOpenSection();
  const modules = useEnglishModules();
  const totals = modules.data && modules.data.length > 0 ? englishTotals(modules.data) : null;
  const title = m("shell.studyEnglishLessons");
  const progress = totals ? format(t("english").progress, { done: String(totals.done), total: String(totals.total) }) : null;
  return (
    <EnterItem index={index}>
      <View style={{ gap: 10 }}>
        <SectionHeading title={shell["nav.english"]} />
        {/* Сбой чтения строку не прячет: раздел открывается и сам показывает ошибку с повтором. */}
        <NavCard label={progress ? `${title}. ${progress}` : title} onPress={() => openSection("english", "/english")} testID="study-english">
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

/** Значок теста по ключу: английский - проверка написания; незнакомый - список с галочками (теста интересов на «Учёбе» нет). */
const TEST_ICON: Readonly<Record<string, LucideIcon>> = { english36: SpellCheck };

function TestRow({ row }: { row: StudyTestRow }) {
  const openSection = useOpenSection();
  // `from=study`: выход из теста возвращает в «Учёбу», а не в каталог «Тестов» (`learning/tests/exit.ts`).
  const params = row.attemptId ? { key: row.key, attempt: row.attemptId, from: "study" } : { key: row.key, from: "study" };
  return (
    <NavCard
      label={`${row.title}. ${row.status}. ${row.action}`}
      onPress={() => openSection("tests", { pathname: "/tests/[key]", params })}
      testID={`study-test-${row.key}`}
    >
      <IconTile icon={TEST_ICON[row.key] ?? ListChecks} />
      {/* Пилюля справа, а когда рядом с названием не помещается (экран 320 pt, крупный шрифт) - строкой под ним: название не рвётся
          посередине слова («Профориент-ация»). */}
      <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: 14, rowGap: 8 }} testID={`study-test-body-${row.key}`}>
        <View style={{ flexShrink: 1, gap: 2 }}>
          <Text variant="body" style={font.rowTitle} numberOfLines={2}>
            {row.title}
          </Text>
          <Text variant="secondary" tone={row.state === "done" ? "ok" : "text2"} style={font.sub} testID={`study-test-status-${row.key}`}>
            {row.status}
          </Text>
        </View>
        <Pill label={row.action} />
      </View>
    </NavCard>
  );
}

export function TestsStudySection({ index }: { index: number }) {
  const { m, t } = useLang();
  const s = t("tests");
  const catalog = useAssessmentCatalog();
  const rows = catalog.data ? studyTestRows(catalog.data, s) : null;
  // В каталоге есть тесты, даже если на «Учёбе» их строк нет (профориентация живёт в «Профессиях»): «Все тесты» ведут и к ним.
  const anyTest = (catalog.data?.instruments.length ?? 0) > 0;
  const openSection = useOpenSection();
  // «Все тесты» - страница «Тесты» с историей попыток (раньше до неё доходили только из «Профиля»); без тестов вести некуда.
  const all = anyTest ? <LinkButton label={s.backToCatalog} onPress={() => openSection("tests", "/tests")} testID="study-tests-all" /> : null;
  return (
    <EnterItem index={index}>
      <View style={{ gap: 10 }} testID="study-tests">
        <SectionHeading title={s.title} count={rows && rows.length > 0 ? rows.length : null} action={all} />
        {!rows ? (
          catalog.status === "error" ? (
            <InlineAlert message={m(loadErrorKey(catalog.error))} retryLabel={m("gate.retry")} onRetry={() => void catalog.refetch()} testID="study-tests-error" />
          ) : (
            <CardSkeleton label={m("state.loading")} lines={2} />
          )
        ) : rows.length === 0 ? (
          anyTest ? null : (
            <Text variant="secondary" tone="text2" testID="study-tests-empty">
              {s.emptyTitle}
            </Text>
          )
        ) : (
          rows.map((row) => <TestRow key={row.key} row={row} />)
        )}
      </View>
    </EnterItem>
  );
}

/**
 * «Университеты» на «Учёбе» (замечание шефа 02.12.2026: не в «Ещё»): карточка каталога вузов со счётом избранного, как строка
 * прежней группы «Выбор» на «Ещё». Последней на вкладке: сначала сама учёба (CSCA, английский, тесты).
 * Своего заголовка у карточки нет (одно слово дважды), поэтому над ней тот же отступ, что у заголовка секции (`SectionHeading`: 8 pt
 * сверху плюс зазор вкладки 16 pt): с одним зазором 16 pt она читается третьей строкой блока «Тесты» (код-ревью #1636, снимок «После»).
 */
export function UniversitiesStudySection({ index }: { index: number }) {
  const { shell, m, format } = useLang();
  const favorites = useFavorites();
  const count = favorites.data?.total ?? 0;
  const title = shell["nav.universities"];
  const value = count > 0 ? format(m("shell.moreFavorites"), { count: String(count) }) : null;
  // Раздел с начала: вуз или страна, оставшиеся в стеке раздела с прошлого раза, не встают под каталог (`shell/open-section.ts`).
  const openSection = useOpenSection();
  return (
    <EnterItem index={index} style={{ marginTop: 8 }} testID="study-universities-section">
      <NavCard label={value ? `${title}. ${value}` : title} onPress={() => openSection("universities", "/universities")} testID="study-universities">
        <IconTile icon={Landmark} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="body" style={font.rowTitle}>
            {title}
          </Text>
          {value ? (
            <Text variant="secondary" tone="text2" style={font.sub} testID="study-universities-favorites">
              {value}
            </Text>
          ) : null}
        </View>
        <Chevron />
      </NavCard>
    </EnterItem>
  );
}
