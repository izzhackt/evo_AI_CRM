import { PageShell } from "@/components/kit";
import { AdmissionsBoardNext } from "@/components/staff/admissions-pipeline-next/AdmissionsBoardNext";
import { AdmissionsStudentCount } from "@/components/staff/admissions-pipeline-next/AdmissionsStudentCount";

/**
 * «Воронка поступления» нового вида целиком: рамка страницы («Добавить студента» приходит готовым со страницы, это та же
 * клиентская часть), строка инструментов (поиск, фильтры) и доска. Показывается через `AdmissionsPipelineNextLazy`.
 * С 15.12.2026 доска одна, без вкладок «Поступление» и «Виза и выезд» (решение владельца): все шаги страны в одном ряду.
 * 18.12.2026 (просьба сотрудницы): выбрана страна - заголовок страница называет её («Китай»), под ним число студентов на доске
 * (дела с учётом фильтров) и «Воронка поступления». Доска читает до 400 дел; если их больше, вместо числа «Больше 400 студентов».
 * 22.12.2026: то же число следует поиску при наборе и считает все совпавшие дела, включая скрытые за «Показать ещё».
 */
export function AdmissionsPipelineNextPage({ actions, toolbar, countryTitle = null, ...board }: Readonly<{
  actions?: React.ReactNode;
  toolbar: React.ReactNode;
  /** Название выбранной страны или раздела («Китай», «Европа»); `null` - все страны. */
  countryTitle?: string | null;
} & React.ComponentProps<typeof AdmissionsBoardNext>>) {
  // Число студентов - заметная нейтральная плашка под заголовком (просьба владельца «заметнее», 18.12.2026).
  const students = board.boardUnavailable ? null : <AdmissionsStudentCount rows={board.rows} truncated={board.truncated} />;
  const meta = students || countryTitle ? (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {students}
      {countryTitle ? <span>Воронка поступления</span> : null}
    </span>
  ) : undefined;
  return (
    <PageShell title={countryTitle ?? "Воронка поступления"} testId="v3-admissions-pipeline" actions={actions} meta={meta}>
      {toolbar}
      <AdmissionsBoardNext {...board} />
    </PageShell>
  );
}
