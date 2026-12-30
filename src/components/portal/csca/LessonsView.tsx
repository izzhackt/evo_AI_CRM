import type { Locale } from "@/lib/i18n-data";
import type { CscaHome } from "@/lib/portal/csca";
import { cscaContinueView, cscaExamRow, cscaPath } from "@/lib/portal/csca-path";
import type { PortalStrings } from "@/lib/portal/i18n";

import { ContinueCard } from "./ContinueCard";
import { PathView } from "./PathView";
import { QuickRows } from "./QuickRows";

type Strings = PortalStrings<"csca">;

/**
 * Вкладка «Занятия», главный экран раздела (31.12.2026): один шаг с большой кнопкой, две строки (ошибки, экзамен) и путь
 * «диагностика → модули → пробный тест». Всё посчитано общей с приложением моделью `csca-path.ts` из
 * `learning_track_home_v1`.
 */
export function CscaLessonsView({ home, locale, strings }: { home: CscaHome; locale: Locale; strings: Strings }) {
  return (
    <div className="cs-lessons">
      <ContinueCard view={cscaContinueView(home, locale, strings)} strings={strings} />
      <QuickRows review={home.review} exam={cscaExamRow(home, locale, strings)} strings={strings} />
      <PathView path={cscaPath(home, locale, strings)} locale={locale} strings={strings} />
    </div>
  );
}
