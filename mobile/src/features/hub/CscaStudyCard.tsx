// Карточка CSCA на «Учёбе» (новый вид, 30.11.2026): шапка-переход в раздел (название с шевроном, дата и отсчёт до выбранного
// студентом экзамена, без выбора - до ближайшего), блок «План до экзамена» (этап, пройденные темы, полоса) и кнопки: главная с
// подписью «Следующего шага» раздела («Начать тест», «Продолжить»…) и «Повторить ошибки» - только когда на сегодня есть что
// повторять. Чтение то же, что у раздела и карточки «Главной» (`learning_track_home_v1`). Не прочиталось - остаётся шапка-переход:
// ошибку покажет сам раздел.
import { NotebookPen, Redo2 } from "lucide-react-native";
import { Pressable, View } from "react-native";

import { useCscaHome } from "@/api/queries";
import { cscaStudyView } from "@/features/hub/study-model";
import { PrimaryButton, SecondaryButton } from "@/features/hub/controls";
import { Chevron, HubCard, IconTile, ProgressLine, font } from "@/features/hub/parts";
import { openNextStep } from "@/features/learning/csca/LessonsView";
import { CSCA_TOPICS_FALLBACK } from "@/features/learning/csca/routes";
import { useLang } from "@/i18n/LangProvider";
import { useOpenSection, useResetSection } from "@/shell/open-section";
import { useTheme } from "@/theme/ThemeProvider";
import { Skeleton } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

export function CscaStudyCard() {
  const { lang, m, t } = useLang();
  const { tokens } = useTheme();
  const c = t("csca");
  const home = useCscaHome(true);
  const data = home.data;
  // Раздел и шаг занятий - с начала стека CSCA: прежний урок не остаётся под новым, «назад» ведёт на главную CSCA.
  const openSection = useOpenSection();
  const resetSection = useResetSection();
  const openStep = (step: Parameters<typeof openNextStep>[0]) => {
    resetSection("csca");
    openNextStep(step);
  };
  const view = data ? cscaStudyView(data, lang, c, { exam: m("shell.studyExam"), toExam: m("shell.studyToExam"), topicsDone: m("shell.studyTopicsDone") }) : null;
  // Без трека (программа не опубликована) плана и кнопок нет: шапка с датой экзамена, раздел сам скажет «Занятия готовятся».
  const plan = data !== undefined && data.modules.length > 0 && view !== null;
  const countdown = view?.countdown ?? null;
  const headLabel = [c.title, view?.examLine, countdown ? [countdown.value, countdown.label].filter(Boolean).join(" ") : null].filter(Boolean).join(". ");
  return (
    <HubCard testID="study-csca" style={{ padding: 16, gap: 14 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={headLabel} onPress={() => openSection("csca", "/csca")} testID="study-csca-open" style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52 }}>
        <IconTile icon={NotebookPen} />
        <View style={{ flex: 1, gap: 2 }}>
          {/* Шеврон у названия: шапка - переход в раздел (правый край занимает отсчёт, у даты экзамена место не отнимается). */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
            <Text variant="heading" style={[font.cardTitle, { flexShrink: 1 }]}>
              {c.title}
            </Text>
            <View testID="study-csca-chevron">
              <Chevron />
            </View>
          </View>
          {view ? (
            <Text variant="secondary" tone="text2" style={font.sub} testID="study-csca-exam">
              {view.examLine}
            </Text>
          ) : null}
        </View>
        {countdown ? (
          <View style={{ alignItems: "flex-end", maxWidth: "45%" }} testID="study-csca-countdown">
            <Text variant="display" style={font.big}>
              {countdown.value}
            </Text>
            {countdown.label ? (
              <Text variant="caption" tone="text2" style={[font.label, { fontSize: 12, textAlign: "right" }]}>
                {countdown.label}
              </Text>
            ) : null}
          </View>
        ) : null}
      </Pressable>
      {plan ? (
        <>
          <View style={{ backgroundColor: tokens.bg, borderRadius: 14, padding: 12, gap: 6 }} testID="study-csca-plan">
            <Text variant="caption" tone="text2" style={font.label}>
              {m("shell.studyPlan")}
            </Text>
            <Text variant="body" style={{ ...font.rowTitle, fontSize: 15.5 }} testID="study-csca-stage">
              {view.stage}
            </Text>
            <Text variant="secondary" tone="text2" style={font.sub} testID="study-csca-done">
              {view.doneLabel}
            </Text>
            <ProgressLine done={view.done} total={view.total} label={view.doneLabel} testID="study-csca-bar" />
          </View>
          {/* Главная кнопка забирает место, вторая по подписи; на узком экране или крупном шрифте она уходит строкой ниже. */}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
            <PrimaryButton
              label={view.actionLabel}
              accessibilityLabel={`${view.actionLabel}: ${view.stage}`}
              onPress={() => (view.next ? openStep(view.next) : openSection("csca", CSCA_TOPICS_FALLBACK))}
              style={{ flexGrow: 1, flexBasis: 120 }}
              testID="study-csca-continue"
            />
            {/* Через `openNextStep`: повторение открывается с главной CSCA под ним (якорь), как и следующий шаг. */}
            {view.showReview ? <SecondaryButton label={c.openReview} icon={Redo2} onPress={() => openStep({ kind: "review" })} testID="study-csca-review" /> : null}
          </View>
        </>
      ) : data === undefined && home.status === "pending" ? (
        <Skeleton height={64} radius={14} />
      ) : null}
    </HubCard>
  );
}
