import { useMemo } from "react";

import { PageShell, SectionTabs, type SectionTab } from "@/components/kit";
import { AdmissionsBoardNext } from "@/components/staff/admissions-pipeline-next/AdmissionsBoardNext";
import { useLiveSearchParam } from "@/components/staff/board/BoardInstantSearch";
import { admissionsPipelineDirectionOfCountry, stageTabFor } from "@/lib/admissions-pipeline-steps";
import { admissionsCaseFilter } from "@/lib/v3/admissions-board-search";

/**
 * «Воронка поступления» нового вида целиком: рамка страницы («Добавить студента» приходит готовым со страницы, это та же
 * клиентская часть), вкладки разделов (ссылки `?tab=` с числами), строка инструментов (поиск, страна, куратор — те же
 * части, что у прежней доски) и доска. Показывается через `AdmissionsPipelineNextLazy`.
 * Поиск отбирает карточки на месте (04.12.2026): числа вкладок и их адреса следуют за запросом из адреса.
 */
export function AdmissionsPipelineNextPage({ actions, tabs, toolbar, ...board }: Readonly<{
  actions?: React.ReactNode;
  tabs: readonly SectionTab[];
  toolbar: React.ReactNode;
} & React.ComponentProps<typeof AdmissionsBoardNext>>) {
  const q = useLiveSearchParam();
  const filterRows = useMemo(() => admissionsCaseFilter(board.rows), [board.rows]);
  const liveTabs = useMemo(() => {
    const direction = admissionsPipelineDirectionOfCountry(board.query.country);
    const matched = filterRows(q);
    return tabs.map((tab) => ({
      ...tab,
      count: tab.count == null ? tab.count : matched.filter((row) => stageTabFor(row.pipelineStage, direction) === tab.key).length,
      href: tab.href ? withQuery(tab.href, q) : tab.href,
    }));
  }, [tabs, filterRows, board.query.country, q]);
  return (
    <PageShell title="Воронка поступления" testId="v3-admissions-pipeline" actions={actions}>
      <SectionTabs label="Разделы воронки поступления" tabs={liveTabs} value={board.tab} />
      {toolbar}
      <AdmissionsBoardNext {...board} />
    </PageShell>
  );
}

function withQuery(href: string, q: string): string {
  const url = new URL(href, "http://local");
  if (q.trim()) url.searchParams.set("q", q.trim()); else url.searchParams.delete("q");
  return `${url.pathname}${url.search}`;
}
