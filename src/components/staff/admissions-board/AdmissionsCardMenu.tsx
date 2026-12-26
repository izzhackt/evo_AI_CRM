"use client";

import { useEffect, useId, useRef, useState } from "react";

import { Icon } from "@/components/icons";
import { TopLayerMenu } from "@/components/staff/board/TopLayerMenu";
import type { MoveTarget } from "@/components/staff/admissions-board/board-model";
import { admissionsMoveTargets } from "@/lib/admissions-pipeline-steps";
import type { AdmissionsPipelineRow } from "@/lib/platform-admissions-pipeline-contract";

const MENU_ITEM_CLASS = "flex min-h-11 w-full items-center rounded-nav px-2 text-left text-sm text-fg hover:bg-surface-2";

/**
 * «Действия с делом» — меню в top layer (`TopLayerMenu`): колонка с
 * `overflow-y-auto` больше не обрезает его до первой строки. Все этапы доски
 * по порядку (с 15.12.2026 доска одна, без вкладок), отдельно «Убрать из
 * воронки» с подтверждением. «Открыть дело» в меню нет: дело
 * открывает имя на карточке.
 */
export function AdmissionsCardMenu({ row, direction, onMove, completeLabel = null, onComplete }: Readonly<{
  row: AdmissionsPipelineRow;
  /** Направление доски (фильтр «Страна»); шаги, которых нет на доске самого дела, меню не предлагает. */
  direction: string | null;
  onMove: (target: MoveTarget) => void;
  /** Колонка завершённых этой доски (26.12.2026): пункт после шагов открывает «Завершить дело». */
  completeLabel?: string | null;
  onComplete?: () => void;
}>) {
  const removeTriggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const returnFocusToTrigger = useRef(false);
  const confirmTextId = useId();
  // «Убрать из воронки» hides the case from every curator's board, so it never
  // runs from a single click: the item opens an inline confirmation first.
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  useEffect(() => {
    if (confirmingRemove) {
      cancelRef.current?.focus();
    } else if (returnFocusToTrigger.current) {
      returnFocusToTrigger.current = false;
      removeTriggerRef.current?.focus();
    }
  }, [confirmingRemove]);
  const cancelRemove = () => {
    returnFocusToTrigger.current = true;
    setConfirmingRemove(false);
  };
  const targets = admissionsMoveTargets(direction, row);
  return (
    <TopLayerMenu
      label={`Действия с делом: ${row.studentDisplayName}`}
      menuLabel="Действия с делом"
      trigger={<Icon name="more-horizontal" size={20} />}
      triggerClassName="flex size-11 items-center justify-center rounded-nav text-fg-2 hover:bg-surface-2 hover:text-fg"
      menuClassName="w-64 rounded-ctl border border-border bg-surface p-1 shadow-evo-lg"
      testId="v3-admissions-pipeline-move"
      onOpenChange={(open) => {
        if (!open) setConfirmingRemove(false);
      }}
      onKeyDown={(event) => {
        // Escape сначала отменяет подтверждение удаления, а меню закрывает
        // уже следующий Escape (его обрабатывает сам popover).
        if (event.key !== "Escape" || !confirmingRemove) return;
        event.preventDefault();
        event.stopPropagation();
        cancelRemove();
      }}
    >
      {(close) => (
        <>
          <p className="t-caption px-2 pb-0.5 pt-1 text-fg-3">Переместить в…</p>
          {targets.map((step) => (
            <button
              key={step.key}
              type="button"
              className={MENU_ITEM_CLASS}
              onClick={() => { close(); onMove({ stage: step.key }); }}
            >
              {step.label}
            </button>
          ))}
          {completeLabel && onComplete ? (
            <button type="button" className={MENU_ITEM_CLASS} onClick={() => { close(); onComplete(); }}>
              {completeLabel}…
            </button>
          ) : null}
          <hr className="my-1 border-border" />
          {confirmingRemove ? (
            <div role="group" aria-labelledby={confirmTextId} className="rounded-nav bg-danger-weak p-2">
              <p id={confirmTextId} className="t-body-compact break-words px-1 text-fg">
                Убрать «{row.studentDisplayName}» из воронки? Дело останется в «Студентах».
              </p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  className="inline-flex min-h-11 flex-1 items-center justify-center rounded-ctl border border-danger bg-danger px-3 text-sm font-semibold text-on-accent hover:bg-danger/90"
                  onClick={() => { close(); onMove({ remove: true }); }}
                >
                  Убрать
                </button>
                <button
                  ref={cancelRef}
                  type="button"
                  className="inline-flex min-h-11 flex-1 items-center justify-center rounded-ctl border border-control-edge bg-surface px-3 text-sm font-semibold text-fg-2 hover:bg-surface-2 hover:text-fg"
                  onClick={cancelRemove}
                >
                  Отмена
                </button>
              </div>
            </div>
          ) : (
            <button
              ref={removeTriggerRef}
              type="button"
              className="flex min-h-11 w-full items-center rounded-nav px-2 text-left text-sm font-medium text-danger hover:bg-danger-weak"
              onClick={() => setConfirmingRemove(true)}
            >
              Убрать из воронки
            </button>
          )}
        </>
      )}
    </TopLayerMenu>
  );
}
