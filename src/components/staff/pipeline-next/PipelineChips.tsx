import Link from "next/link";

import { BoardReset } from "@/components/staff/board/Board";
import { AppliedFilter, AppliedFilters } from "@/components/staff/list-next/LinkFilters";
import { chosenMenus, type LinkFilterMenu } from "@/components/staff/list-next/link-filters-model";
import { pipelineHref, type PipelineQuery } from "@/lib/v3/pipeline-query";
import { closureWords, pipelineWords } from "@/lib/v3/wording";

const LINK = "inline-flex min-h-11 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg";

/** Выбранное — чипами под строкой: крестик снимает только свой выбор. «Сбросить» — когда их больше одного. */
export function PipelineChips({ query, stage, stageWord, menus, resetHref }: Readonly<{
  query: PipelineQuery;
  stage: string | null;
  /** Слово чипа «Этап»; `null` — отмечены все рабочие этапы. */
  stageWord: string | null;
  menus: readonly LinkFilterMenu[];
  resetHref: string;
}>) {
  const count = chosenMenus(menus).length + (stageWord === null ? 0 : 1) + (query.q === null ? 0 : 1);
  if (count === 0) return null;
  // `min-w-0`: длинное имя ответственного обрезается многоточием, а не раздвигает страницу вбок.
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2" data-testid="v3-pipeline-applied">
      {stageWord !== null ? <AppliedFilter href={pipelineHref(query, null)} label={`Убрать фильтр: Этап: ${stageWord}`}>Этап: {stageWord}</AppliedFilter> : null}
      <AppliedFilters menus={menus} />
      {query.q !== null ? <AppliedFilter href={pipelineHref({ ...query, q: null }, stage)} label={`Убрать поиск: ${query.q}`} short>Поиск: {query.q}</AppliedFilter> : null}
      {count > 1 ? <BoardReset href={resetHref} /> : null}
    </div>
  );
}

/** Почему колонки «Проваленные» нет, хотя она отмечена: чтение закрытых не умеет искать и отбирать, и доска этого не скрывает. */
export function ClosedNarrowedNote() {
  return (
    <p className="flex flex-wrap items-center gap-x-3 t-meta text-fg-2" data-testid="v3-pipeline-closed-narrowed">
      {pipelineWords.closedNarrowed}
      <Link href="/pipeline?view=closed" prefetch={false} className={LINK}>{closureWords.lead.closedListTitle}</Link>
    </p>
  );
}

/** Показывать нечего: сняты все галочки, или отмечено одно «Неразобранное», а фильтры его убрали. */
export function PipelineNoColumns({ nothingTicked, query }: Readonly<{ nothingTicked: boolean; query: PipelineQuery }>) {
  return (
    <div className="grid justify-items-start gap-2 py-6" data-testid="v3-pipeline-no-columns">
      <p role="status" className="t-body text-fg">{nothingTicked ? pipelineWords.nothingTicked : pipelineWords.unsortedNarrowed}</p>
      <Link href={pipelineHref(query, null)} scroll={false} className={LINK}>{pipelineWords.showAllStages}</Link>
    </div>
  );
}
