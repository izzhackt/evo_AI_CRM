import { PageShell } from "@/components/kit";
import { AdmissionsBoardNext } from "@/components/staff/admissions-pipeline-next/AdmissionsBoardNext";

/**
 * «Воронка поступления» нового вида целиком: рамка страницы («Добавить студента» приходит готовым со страницы, это та же
 * клиентская часть), строка инструментов (поиск, фильтры) и доска. Показывается через `AdmissionsPipelineNextLazy`.
 * С 15.12.2026 доска одна, без вкладок «Поступление» и «Виза и выезд» (решение владельца): все шаги страны в одном ряду.
 * 18.12.2026 (просьба сотрудницы): выбрана страна - заголовок страница называет её («Китай»), под ним число студентов на доске
 * (дела с учётом фильтров) и «Воронка поступления». Доска читает до 400 дел; если их больше, вместо числа «Больше 400 студентов».
 */
export function AdmissionsPipelineNextPage({ actions, toolbar, countryTitle = null, ...board }: Readonly<{
  actions?: React.ReactNode;
  toolbar: React.ReactNode;
  /** Название выбранной страны или раздела («Китай», «Европа»); `null` - все страны. */
  countryTitle?: string | null;
} & React.ComponentProps<typeof AdmissionsBoardNext>>) {
  const students = board.boardUnavailable ? null
    : board.truncated ? "Больше 400 студентов"
      : `${board.rows.length} ${studentsWord(board.rows.length)}`;
  const meta = countryTitle ? [students, "Воронка поступления"].filter(Boolean).join(" · ") : students;
  return (
    <PageShell title={countryTitle ?? "Воронка поступления"} testId="v3-admissions-pipeline" actions={actions} meta={meta ?? undefined}>
      {toolbar}
      <AdmissionsBoardNext {...board} />
    </PageShell>
  );
}

function studentsWord(count: number): string {
  const tail = count % 100;
  if (tail >= 11 && tail <= 14) return "студентов";
  if (count % 10 === 1) return "студент";
  return count % 10 >= 2 && count % 10 <= 4 ? "студента" : "студентов";
}
