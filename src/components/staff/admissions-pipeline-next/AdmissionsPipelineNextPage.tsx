import { PageShell } from "@/components/kit";
import { AdmissionsBoardNext } from "@/components/staff/admissions-pipeline-next/AdmissionsBoardNext";

/**
 * «Воронка поступления» нового вида целиком: рамка страницы («Добавить студента» приходит готовым со страницы, это та же
 * клиентская часть), строка инструментов (поиск, фильтры) и доска. Показывается через `AdmissionsPipelineNextLazy`.
 * С 15.12.2026 доска одна, без вкладок «Поступление» и «Виза и выезд» (решение владельца): все шаги страны в одном ряду.
 */
export function AdmissionsPipelineNextPage({ actions, toolbar, ...board }: Readonly<{
  actions?: React.ReactNode;
  toolbar: React.ReactNode;
} & React.ComponentProps<typeof AdmissionsBoardNext>>) {
  return (
    <PageShell title="Воронка поступления" testId="v3-admissions-pipeline" actions={actions}>
      {toolbar}
      <AdmissionsBoardNext {...board} />
    </PageShell>
  );
}
