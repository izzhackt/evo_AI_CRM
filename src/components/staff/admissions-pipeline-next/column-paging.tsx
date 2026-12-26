import { useRef, useState } from "react";

const COLUMN_STEP = 20;

/**
 * 26.11.2026: длинная колонка («Документы» — 66 дел) показывает первые 20, «Показать ещё» прибавляет по 20 и ставит фокус на первое
 * новое дело; хвост в пару дел показывается сразу. Общее у колонок этапов и «Успешно завершённых».
 */
export function useColumnPaging(count: number) {
  const listRef = useRef<HTMLUListElement>(null);
  const [shown, setShown] = useState(COLUMN_STEP);
  const limit = count - shown <= 2 ? count : shown;
  const hidden = count - limit;
  const more = () => {
    setShown(limit + COLUMN_STEP);
    requestAnimationFrame(() => listRef.current?.querySelectorAll<HTMLElement>("li > article a[href^='/profile']")[limit]?.focus());
  };
  return { listRef, limit, hidden, step: Math.min(COLUMN_STEP, hidden), more };
}

export function ColumnMoreButton({ hidden, step, onMore, title }: Readonly<{ hidden: number; step: number; onMore: () => void; title: string }>) {
  if (hidden <= 0) return null;
  return (
    <button type="button" onClick={onMore} data-testid="v3-admissions-column-more"
      className="mt-1.5 flex min-h-11 w-full items-center justify-center rounded-ctl border border-border bg-surface t-item text-fg-2 hover:bg-surface-2 hover:text-fg">
      Показать ещё {step}<span className="sr-only"> — {title}, скрыто {hidden}</span>
    </button>
  );
}
