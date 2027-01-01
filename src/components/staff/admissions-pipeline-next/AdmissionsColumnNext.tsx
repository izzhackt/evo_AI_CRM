import { useDroppable } from "@dnd-kit/core";

import { AdmissionsCardNext } from "@/components/staff/admissions-pipeline-next/AdmissionsCardNext";
import { ColumnMoreButton, useColumnPaging } from "@/components/staff/admissions-pipeline-next/column-paging";
import type { MoveTarget } from "@/components/staff/admissions-board/board-model";
import { BoardColumnCard } from "@/components/staff/board-next/BoardColumnCard";
import { BOARD_EMPTY } from "@/components/staff/board/Board";
import { cn } from "@/lib/utils";
import type { AdmissionsPipelineRow, AdmissionsPipelineStage } from "@/lib/platform-admissions-pipeline-contract";

/**
 * Колонка этапа: карточка набора (`BoardColumnCard`), в которую можно бросить дело (`useDroppable`). На телефоне виден один этап, названный выбором
 * «Этап» над списком, — заголовок колонки там повторял бы его и скрыт.
 */
export function AdmissionsColumnNext({ stage, title, hint = null, direction, rows, showCurator, visibleNarrow, returnTo, onMove, completeLabel = null, onComplete }: Readonly<{
  stage: AdmissionsPipelineStage;
  /** Слово колонки этой доски (`boardStageLabel`): у «Всех стран» и «Европы» — слова стран, а от трёх — общее слово. */
  title: string;
  /** Все слова стран (`boardStageHint`) — подсказка заголовка, когда в нём общее слово. */
  hint?: string | null;
  direction: string | null;
  rows: readonly AdmissionsPipelineRow[];
  showCurator: boolean;
  visibleNarrow: boolean;
  returnTo: string;
  onMove: (studentCaseId: string, target: MoveTarget) => void;
  /** Подпись колонки завершённых этой доски (пункт меню карточки); null — колонки нет. */
  completeLabel?: string | null;
  onComplete?: (studentCaseId: string) => void;
}>) {
  const { setNodeRef, isOver } = useDroppable({ id: stage, data: { title } });
  // Перетащить можно и в свёрнутую колонку — бросают на колонку, а не на место в ней.
  const { listRef, limit, hidden, step, more } = useColumnPaging(rows.length);
  return (
    <section ref={setNodeRef} aria-label={title} data-testid="v3-admissions-pipeline-column" data-stage={stage} data-stage-tone={stage}
      className={cn("min-w-0 rounded-card", visibleNarrow ? "block" : "hidden @[43.75rem]:block", isOver && "outline-2 -outline-offset-2 outline-dashed outline-control-edge")}>
      {/* Цвет этапа (04.12.2026): полоса сверху колонки (`.v3-stage-band`), у карточек — точка их этапа. */}
      <BoardColumnCard title={title} titleHint={hint ?? undefined} count={rows.length} className={cn("v3-stage-band", isOver && "bg-surface-2")} headerClassName="@max-[43.75rem]:hidden"
        titleClassName="line-clamp-none">
        <ul ref={listRef} className="flex flex-col gap-1.5">
          {rows.slice(0, limit).map((row) => (
            <li key={row.studentCaseId}>
              <AdmissionsCardNext row={row} direction={direction} showCurator={showCurator} returnTo={returnTo} onMove={(target) => onMove(row.studentCaseId, target)}
                completeLabel={completeLabel} onComplete={onComplete ? () => onComplete(row.studentCaseId) : undefined} />
            </li>
          ))}
          {rows.length === 0 ? <li className="t-meta px-1.5 py-1 text-fg-3">{BOARD_EMPTY.cases}</li> : null}
        </ul>
        <ColumnMoreButton hidden={hidden} step={step} onMore={more} title={title} />
      </BoardColumnCard>
    </section>
  );
}
