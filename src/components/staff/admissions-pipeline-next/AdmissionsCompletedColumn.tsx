import { useDroppable } from "@dnd-kit/core";

import { AdmissionsCardBody } from "@/components/staff/admissions-pipeline-next/AdmissionsCardNext";
import { ColumnMoreButton, useColumnPaging } from "@/components/staff/admissions-pipeline-next/column-paging";
import type { CompletedColumnData } from "@/components/staff/admissions-board/board-model";
import { BoardColumnCard } from "@/components/staff/board-next/BoardColumnCard";
import { BOARD_CARD_CLASS, BOARD_EMPTY } from "@/components/staff/board/Board";
import { ADMISSIONS_COMPLETED_COLUMN } from "@/lib/platform-admissions-pipeline-contract";
import { cn } from "@/lib/utils";

/**
 * «Успешно завершённые» (26.12.2026, слова владельца): дела, закрытые «Поступил», после всех шагов. Карточки не перетаскиваются
 * и без меню — вернуть дело в работу можно в самом деле. Дело, брошенное в колонку, открывает «Завершить дело».
 */
export function AdmissionsCompletedColumn({ data, showCurator, visibleNarrow, returnTo }: Readonly<{
  data: CompletedColumnData;
  showCurator: boolean;
  visibleNarrow: boolean;
  returnTo: string;
}>) {
  const { label, rows, unavailable, truncated } = data;
  const { setNodeRef, isOver } = useDroppable({ id: ADMISSIONS_COMPLETED_COLUMN, data: { title: label } });
  const { listRef, limit, hidden, step, more } = useColumnPaging(rows.length);
  return (
    <section ref={setNodeRef} aria-label={label} data-testid="v3-admissions-completed-column" data-stage-tone="arrived"
      className={cn("min-w-0 rounded-card", visibleNarrow ? "block" : "hidden @[43.75rem]:block", isOver && "outline-2 -outline-offset-2 outline-dashed outline-control-edge")}>
      <BoardColumnCard title={label} count={rows.length} className={cn("v3-stage-band", isOver && "bg-surface-2")} headerClassName="@max-[43.75rem]:hidden">
        {unavailable ? <p role="alert" className="t-meta px-1.5 py-1 text-danger">Не удалось загрузить завершённые дела.</p> : null}
        <ul ref={listRef} className="flex flex-col gap-1.5">
          {rows.slice(0, limit).map((row) => (
            <li key={row.studentCaseId}>
              <article className={BOARD_CARD_CLASS} data-testid="v3-admissions-completed-card" data-student-case-id={row.studentCaseId}>
                {/* Точка — цвет «Прибыл»: дело прошло путь, на каком бы шаге его ни закрыли, — и на доске без «Прибыл» (Чехия): направление не передаётся. */}
                <AdmissionsCardBody row={{ ...row, pipelineStage: "arrived" }} showCurator={showCurator} returnTo={returnTo} />
              </article>
            </li>
          ))}
          {rows.length === 0 && !unavailable ? <li className="t-meta px-1.5 py-1 text-fg-3">{BOARD_EMPTY.cases}</li> : null}
        </ul>
        <ColumnMoreButton hidden={hidden} step={step} onMore={more} title={label} />
        {truncated ? <p className="t-meta px-1.5 py-1 text-fg-3">Показаны последние 400.</p> : null}
      </BoardColumnCard>
    </section>
  );
}
