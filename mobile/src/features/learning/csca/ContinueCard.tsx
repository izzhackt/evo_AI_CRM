// Единственный главный шаг раздела (веб: components/portal/csca/ContinueCard.tsx, модель @web/lib/portal/csca-path): значок,
// «Урок дня» над названием, строка «вид · минуты · задания», красная кнопка («Начать» или «Продолжить»). Пока диагностика не
// пройдена, под кнопкой тихая ссылка на первый урок. Пояснение есть только у диагностики и у «всё пройдено».
import { router } from "expo-router";
import { BookOpen, CheckCheck, Redo2, Timer, type LucideIcon } from "lucide-react-native";
import { Fragment } from "react";
import { Pressable, View } from "react-native";

import type { CscaContinueView, CscaTarget } from "@web/lib/portal/csca-path";

import { PrimaryButton } from "@/features/hub/controls";
import { HubCard, IconTile, font } from "@/features/hub/parts";
import { CARD_PAD, PillButton } from "@/features/learning/csca/parts";
import { useLang } from "@/i18n/LangProvider";
import { sansFont } from "@/theme/fonts";
import { MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

/**
 * Открыть шаг занятий. С якорем (`withAnchor`): шаг открывают и из другой вкладки (карточка CSCA в «Учёбе» и на «Главной»),
 * и без якоря урок оказывался в стеке CSCA один - стрелка «CSCA» уводила на прошлую вкладку. С якорем под ним главная CSCA.
 */
export function openNextStep(target: CscaTarget) {
  const anchor = { withAnchor: true } as const;
  if (target.kind === "test") router.navigate({ pathname: "/csca/test/[formId]", params: { formId: target.formId } }, anchor);
  else if (target.kind === "lesson") router.navigate({ pathname: "/csca/lesson/[lessonId]", params: { lessonId: target.lessonId } }, anchor);
  else router.navigate("/csca/review", anchor);
}

/** Значок шага по его виду; когда идти некуда («Опубликованные уроки пройдены»), двойная галочка. */
const STEP_ICON: Readonly<Record<CscaTarget["kind"], LucideIcon>> = { test: Timer, lesson: BookOpen, review: Redo2 };

/** Строка значков шага («Практика · 5 мин · Заданий: 3»): каждое слово отдельным текстом, перенос только между ними. */
function MetaLine({ entries }: { entries: readonly string[] }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 6, rowGap: 2 }} testID="next-step-meta">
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

export function ContinueCard({ view }: { view: CscaContinueView }) {
  const { t } = useLang();
  const { target, action, skip } = view;
  return (
    <HubCard testID="next-step" style={{ padding: CARD_PAD, gap: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <IconTile icon={target ? STEP_ICON[target.kind] : CheckCheck} />
        {/* Читалка слышит заголовок одной фразой «Урок дня: название», как на вебе. */}
        <View accessible accessibilityRole="header" accessibilityLabel={view.lead ? `${view.lead}: ${view.title}` : view.title} testID="next-step-title" style={{ flex: 1, gap: 2 }}>
          {view.lead ? (
            <Text variant="caption" tone="text2" style={font.label}>
              {view.lead}
            </Text>
          ) : null}
          <Text variant="heading" style={font.cardTitle}>
            {view.title}
          </Text>
        </View>
      </View>
      {view.meta.length > 0 ? <MetaLine entries={view.meta} /> : null}
      {view.note ? (
        <Text variant="secondary" tone="text2" style={font.sub} testID="next-step-why">
          {view.note}
        </Text>
      ) : null}
      {target && action ? (
        <PrimaryButton label={action} accessibilityLabel={`${action}: ${view.title}`} onPress={() => openNextStep(target)} testID="next-step-action" />
      ) : (
        <PillButton label={t("csca").openReview} onPress={() => openNextStep({ kind: "review" })} testID="next-step-review" />
      )}
      {skip ? (
        <Pressable accessibilityRole="link" onPress={() => openNextStep({ kind: "lesson", lessonId: skip.lessonId })} testID="next-step-skip" style={{ minHeight: MIN_TARGET, justifyContent: "center", alignSelf: "center", marginVertical: -6 }}>
          <Text variant="secondary" style={[font.sub, { fontFamily: sansFont("semibold"), textDecorationLine: "underline" }]}>
            {skip.label}
          </Text>
        </Pressable>
      ) : null}
    </HubCard>
  );
}
