// «Английский» в новом виде приложения («Живой EVO», 30.11.2026): строка «‹ Учёба» к оглавлению вкладки, крупный заголовок, у каждого
// модуля карточка (название, «Пройдено уроков: N из M», полоса, красная «Продолжить · Урок N» к первому непройденному уроку - у
// нетронутого модуля «Начать · Урок 1», строки «Повторить ошибки» - только когда банк ошибок не пуст - и «Тест по английскому»), под
// ней плитки уроков по две в ряд: фото 4:3 с английской темой белым чипом, «Урок N» с чипом состояния (только у пройденного и
// начатого), название до трёх строк и серая строка «Заданий: N» (у пройденного «Верно: N из M»).
import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { Languages, ListChecks, Redo2 } from "lucide-react-native";
import { useState } from "react";
import { Image, Pressable, View } from "react-native";

import type { LearningLessonSummary, LearningModule } from "@web/lib/portal/learning";

import { usePortalApi } from "@/api/PortalApi";
import { loadErrorKey, useRefetchOnFocus } from "@/api/queries";
import { BackRow, PrimaryButton, StatusChip } from "@/features/hub/controls";
import { HubCard, HubTitle, ListRow, ProgressLine, RowLine, font } from "@/features/hub/parts";
import { LESSON_COVERS } from "@/features/learning/english/covers";
import { LessonTileCover } from "@/features/learning/english/LessonCover";
import { useEnglishModules, useEnglishReview } from "@/features/learning/queries-english";
import { useLang } from "@/i18n/LangProvider";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { CardSkeleton, EmptyBlock, InlineAlert } from "@/ui/CardParts";
import { EnterItem } from "@/ui/motion";
import { Card, Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

const TILE_GAP = 12;
const TILE_RADIUS = 18;

/**
 * Обложка плитки: фото 4:3 и английская тема белым чипом слева снизу. Урок без фото (новый модуль до выпуска обложек) берёт прежнюю
 * обложку с номером и линейным рисунком. Декоративная: номер и название читаются из подписи плитки.
 */
function TileCover({ lesson, width }: { lesson: LearningLessonSummary; width: number }) {
  const { tokens } = useTheme();
  const cover = LESSON_COVERS[lesson.lessonKey];
  if (!cover) return <LessonTileCover lessonKey={lesson.lessonKey} orderIndex={lesson.orderIndex} done={lesson.completed} width={width} />;
  return (
    // Фото режет своя рамка 4:3 (`overflow: hidden`, явная высота): иначе на вебе оно растягивалось на всю плитку и уходило под подписи.
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID={`lesson-cover-${lesson.lessonKey}`} style={{ position: "relative", width: "100%", height: Math.round((width * 3) / 4), overflow: "hidden", backgroundColor: tokens.skeleton }}>
      <Image source={cover.photo} accessibilityIgnoresInvertColors resizeMode="cover" style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%" }} testID="lesson-cover-photo" />
      <View testID="lesson-topic" style={{ position: "absolute", left: 8, bottom: 8, maxWidth: width - 16, paddingHorizontal: 9, paddingVertical: 3, borderRadius: tokens.radiusChip, backgroundColor: tokens.surface }}>
        <Text variant="tab" numberOfLines={1} accessibilityLanguage="en" style={{ color: tokens.text, fontFamily: sansFont("semibold") }}>
          {cover.label}
        </Text>
      </View>
    </View>
  );
}

/**
 * Плитка: один растянутый по ряду блок несёт фон и тень, нажимаемая область заполняет его целиком (у плитки ниже соседа под
 * фоном не остаётся полосы). Углы фото режет внутренний блок (`overflow: hidden`), тень снаружи: на одном блоке iOS обрезал бы тень.
 */
function LessonTile({ lesson, width }: { lesson: LearningLessonSummary; width: number }) {
  const { lang, t, format } = useLang();
  const { tokens, scheme } = useTheme();
  const e = t("english");
  const title = lang === "ky" ? lesson.metadata.title_ky : lesson.metadata.title_ru;
  const number = format(e.lessonLabel, { n: String(lesson.orderIndex) });
  // Состояние словом только у пройденного и начатого урока (как на сайте); читалка слышит номер, название, число заданий и итог одной строкой.
  const state = lesson.completed ? e.statusCompleted : lesson.draftAttemptId ? e.statusDraft : null;
  const last = lesson.lastResult ? format(e.lastResult, { correct: String(lesson.lastResult.correctCount), total: String(lesson.lastResult.exercisesTotal) }) : null;
  const count = format(e.exercisesCount, { count: String(lesson.exercisesTotal) });
  const spoken = state ? (last ? `${state} · ${last}` : state) : null;
  // Одна серая строка под названием: у пройденного урока «Верно: N из M» последней попытки, у остальных «Заданий: N».
  const detail = lesson.completed && last ? last : count;
  return (
    <View testID={`english-tile-${lesson.lessonKey}`} style={{ width, borderRadius: TILE_RADIUS, backgroundColor: tokens.surface, boxShadow: scheme === "dark" ? undefined : tokens.shadowCard }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${number}. ${title}. ${count}${spoken ? `. ${spoken}` : ""}`}
        onPress={() => router.navigate({ pathname: "/english/lesson/[lessonId]", params: { lessonId: lesson.lessonId } })}
        testID={`english-lesson-${lesson.lessonKey}`}
        style={{ flexGrow: 1, borderRadius: TILE_RADIUS, overflow: "hidden" }}
      >
        <TileCover lesson={lesson} width={width} />
        {/* Подписи на сплошной поверхности плитки: фото кончается над ними. */}
        <View testID={`english-tile-text-${lesson.lessonKey}`} style={{ flexGrow: 1, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 12, gap: 6, backgroundColor: tokens.surface }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6, minHeight: 22 }}>
            <Text variant="caption" tone="text2" style={{ fontFamily: sansFont("semibold"), fontSize: 12.5, lineHeight: 16, flexShrink: 1 }}>
              {number}
            </Text>
            {state ? <StatusChip label={state} tone={lesson.completed ? "ok" : "neutral"} testID={`english-state-${lesson.lessonKey}`} /> : null}
          </View>
          <Text variant="secondary" numberOfLines={3} style={{ fontFamily: sansFont("semibold"), fontSize: 14.5, lineHeight: 19 }}>
            {title}
          </Text>
          <Text variant="caption" tone="text2" style={{ fontSize: 12.5, lineHeight: 16 }} testID={`english-detail-${lesson.lessonKey}`}>
            {detail}
          </Text>
        </View>
      </Pressable>
    </View>
  );
}

/** Две плитки в ряд: ширина берётся у самого блока (поля экрана не зашиты числом), до первого замера плиток нет. */
function LessonGrid({ lessons }: { lessons: readonly LearningLessonSummary[] }) {
  const [width, setWidth] = useState(0);
  const tile = Math.floor((width - TILE_GAP) / 2);
  return (
    <View testID="english-grid" onLayout={(event) => setWidth(Math.round(event.nativeEvent.layout.width))} style={{ flexDirection: "row", flexWrap: "wrap", gap: TILE_GAP }}>
      {tile > 0 ? lessons.map((lesson) => <LessonTile key={lesson.lessonId} lesson={lesson} width={tile} />) : null}
    </View>
  );
}

/** Первый непройденный урок модуля по порядку: к нему ведёт «Продолжить»; всё пройдено - кнопки нет. */
export function firstUnfinished(lessons: readonly LearningLessonSummary[]): LearningLessonSummary | null {
  return [...lessons].sort((a, b) => a.orderIndex - b.orderIndex).find((lesson) => !lesson.completed) ?? null;
}

function ModuleBlock({ module, index }: { module: LearningModule; index: number }) {
  const { lang, t, format } = useLang();
  const e = t("english");
  // «Повторить ошибки» только когда банк ошибок не пуст; сбой чтения банка не роняет карту уроков.
  const review = useEnglishReview(module.moduleId);
  const hasReview = (review.data?.length ?? 0) > 0;
  const progress = format(e.progress, { done: String(module.lessonsCompleted), total: String(module.lessonsTotal) });
  const next = firstUnfinished(module.lessons);
  // Ни одного урока модуля не начинали (нет ни пройденного, ни черновика): «Начать · Урок 1», иначе «Продолжить · Урок N».
  const fresh = module.lessons.every((lesson) => !lesson.completed && !lesson.draftAttemptId);
  const verb = fresh ? t("tests").cardStart : e.continueLesson;
  return (
    <EnterItem index={index}>
      <View style={{ gap: 16 }} testID={`english-module-${module.moduleKey}`}>
        <HubCard style={{ paddingTop: 16, paddingHorizontal: 16, paddingBottom: 4, gap: 10 }}>
          <Text variant="heading" accessibilityRole="header" style={{ ...font.cardTitle, fontSize: 17, lineHeight: 22 }}>
            {lang === "ky" ? module.metadata.title_ky : module.metadata.title_ru}
          </Text>
          <Text variant="secondary" tone="text2" style={font.sub} testID="english-progress">
            {progress}
          </Text>
          <ProgressLine done={module.lessonsCompleted} total={module.lessonsTotal} label={progress} testID="english-progress-bar" />
          {next ? (
            <PrimaryButton
              label={`${verb} · ${format(e.lessonLabel, { n: String(next.orderIndex) })}`}
              onPress={() => router.navigate({ pathname: "/english/lesson/[lessonId]", params: { lessonId: next.lessonId } })}
              style={{ marginTop: 6 }}
              testID="english-continue"
            />
          ) : null}
          <View style={{ marginTop: 6 }} testID="english-module-actions">
            {hasReview ? (
              <>
                <RowLine inset={0} />
                <ListRow icon={Redo2} title={e.reviewEntry} inset={0} onPress={() => router.navigate({ pathname: "/english/review", params: { module: module.moduleId } })} testID="english-review-open" />
              </>
            ) : null}
            <RowLine inset={0} />
            <ListRow icon={ListChecks} title={e.testEntry} inset={0} onPress={() => router.navigate({ pathname: "/tests/[key]", params: { key: "english36" } })} testID="english-test-open" />
          </View>
        </HubCard>
        <LessonGrid lessons={module.lessons} />
      </View>
    </EnterItem>
  );
}

export function EnglishScreen() {
  const { m, t } = useLang();
  const { userKey } = usePortalApi();
  const client = useQueryClient();
  const e = t("english");
  useRefetchOnFocus();
  const modules = useEnglishModules();
  const [pulling, setPulling] = useState(false);
  // Потянуть вниз обновляет и список, и банки ошибок модулей (у каждого свой запрос), иначе строка «Повторить ошибки» отстала бы.
  const refresh = () => {
    setPulling(true);
    void Promise.all([modules.refetch(), client.refetchQueries({ queryKey: ["portal", userKey, "english-review"] })])
      .catch(() => undefined)
      .finally(() => setPulling(false));
  };
  const list = modules.data;
  const study = m("shell.tabStudy");
  return (
    <Screen topInset={false} tabBar onRefresh={refresh} refreshing={pulling}>
      <View style={{ gap: 16 }} testID="english-screen">
        <View>
          {/* Назад - всегда к оглавлению «Учёба» (вкладка раздела), а не по стеку: подпись обещает именно его. */}
          <BackRow label={study} accessibilityLabel={`${m("learn.back")}: ${study}`} onPress={() => router.navigate("/study")} testID="english-back" />
          <HubTitle testID="title-english">{e.title}</HubTitle>
        </View>
        {!list ? (
          modules.status === "error" ? (
            <InlineAlert message={m(loadErrorKey(modules.error))} retryLabel={m("gate.retry")} onRetry={() => void modules.refetch()} testID="english-error" />
          ) : (
            <CardSkeleton label={m("state.loading")} lines={4} />
          )
        ) : list.length === 0 ? (
          <Card>
            <EmptyBlock icon={Languages} title={e.emptyTitle} body={e.emptyBody} />
          </Card>
        ) : (
          list.map((module, index) => <ModuleBlock key={module.moduleId} module={module} index={index} />)
        )}
      </View>
    </Screen>
  );
}
