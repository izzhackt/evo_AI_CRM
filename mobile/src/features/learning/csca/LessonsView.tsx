// Вкладка «Занятия» CSCA (веб: src/components/portal/csca/LessonsView.tsx; модель общая, @web/lib/portal/csca-path). С
// 31.12.2026 («чтобы они прям учились») это главный экран раздела: один следующий шаг с красной кнопкой, две строки (ошибки
// и дни до экзамена) и путь к экзамену от диагностики через модули до пробного теста.
import { useMemo } from "react";
import { View } from "react-native";

import type { CscaHome, CscaSubject } from "@web/lib/portal/csca";
import { cscaContinueView, cscaExamRow, cscaPath } from "@web/lib/portal/csca-path";

import { ContinueCard } from "@/features/learning/csca/ContinueCard";
import { PathView } from "@/features/learning/csca/PathView";
import { QuickRows } from "@/features/learning/csca/QuickRows";
import { useLang } from "@/i18n/LangProvider";

export function LessonsView({ home, subject = "math", onOpenExam }: { home: CscaHome; subject?: CscaSubject; onOpenExam: () => void }) {
  const { lang, t } = useLang();
  const c = t("csca");
  const view = useMemo(() => ({ next: cscaContinueView(home, lang, c), exam: cscaExamRow(home, lang, c), path: cscaPath(home, lang, c) }), [home, lang, c]);
  return (
    <View style={{ gap: 16 }} testID="csca-lessons">
      <ContinueCard view={view.next} subject={subject} />
      <QuickRows review={home.review} exam={view.exam} subject={subject} onOpenExam={onOpenExam} />
      <PathView path={view.path} subject={subject} />
    </View>
  );
}
