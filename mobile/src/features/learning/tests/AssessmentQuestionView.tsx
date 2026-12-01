// Одно задание или утверждение теста: формулировка («N. » перед утверждением orvis92, как веб `AssessmentQuestion.tsx`),
// текст для чтения (английский) и варианты ответа. Сохранение и страницы - забота раннера. Содержание приходит
// от сервера со своей локалью: английские задания читаются диктором как английские, русские утверждения как русские.
// Новый вид (30.11.2026): формулировка 16 полужирным, текст для чтения на серой подложке, варианты - строки со скруглением 14;
// выбранный вариант отмечен кругом, рамкой и лёгким оттенком цвета действия, как вариант задания CSCA (`csca/ItemCard.tsx`).
import { Pressable, View } from "react-native";

import type { AssessmentQuestion, StudentAssessmentKey } from "@web/lib/student-assessment-contract";

import { font } from "@/features/hub/parts";
import { tint } from "@/features/learning/csca/tint";
import { useTheme } from "@/theme/ThemeProvider";
import { MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

export function AssessmentQuestionView({ question, instrumentKey, answer, number, disabled = false, onSelect }: { question: AssessmentQuestion; instrumentKey: StudentAssessmentKey; answer: string | undefined; number: number; disabled?: boolean; onSelect: (questionId: string, optionId: string) => void }) {
  const { tokens } = useTheme();
  const english = instrumentKey === "english36";
  const statement = `${instrumentKey === "orvis92" ? `${number}. ` : ""}${question.prompt}`;
  return (
    <View style={{ gap: 12 }} testID={`assessment-question-${question.id}`}>
      <Text variant="body" accessibilityLanguage={english ? "en" : "ru"} testID={`assessment-prompt-${question.id}`} style={font.rowTitle}>
        {statement}
      </Text>
      {question.passage ? (
        <View style={{ padding: 12, borderRadius: 12, backgroundColor: tokens.bg }}>
          <Text variant="secondary" accessibilityLanguage="en">
            {question.passage}
          </Text>
        </View>
      ) : null}
      {/* Подпись группы - подсказка: контейнер не элемент доступности, и читалка (VoiceOver, TalkBack) вправе её не озвучить. Надёжно
          имя даёт `Text` формулировки прямо перед вариантами: он отдельный элемент, а порядок обхода тот же, что на экране. */}
      <View accessibilityRole="radiogroup" accessibilityLabel={statement} accessibilityLanguage={english ? "en" : "ru"} style={{ gap: 8 }} testID={`assessment-options-${question.id}`}>
        {question.options.map((option) => {
          const on = answer === option.id;
          return (
            <Pressable
              key={option.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, disabled }}
              // Веб: у английских вариантов lang="en", кроме «Не знаю» (русское слово среди английских вариантов).
              accessibilityLanguage={english && option.id !== "unknown" ? "en" : "ru"}
              disabled={disabled}
              onPress={() => onSelect(question.id, option.id)}
              testID={`assessment-option-${question.id}-${option.id}`}
              // Рамка выбранного толще на 1 pt, а поле внутри на столько же меньше: подпись не сдвигается при выборе.
              style={{ minHeight: MIN_TARGET + 8, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: on ? 13 : 14, paddingVertical: on ? 9 : 10, borderRadius: 14, borderWidth: on ? 2 : 1, borderColor: on ? tokens.accent : tokens.line, backgroundColor: on ? tint(tokens.accent, 7) : tokens.surface }}
            >
              <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: on ? tokens.accent : tokens.controlEdge, alignItems: "center", justifyContent: "center" }}>
                {on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: tokens.accent }} /> : null}
              </View>
              <Text variant="body" style={{ flex: 1 }}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
