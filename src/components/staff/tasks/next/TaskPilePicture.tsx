import type { PileTone } from "./pile-copy";

const FRONT = { x: 24, y: 17, width: 72, rx: 15 } as const;

/**
 * Стопка карточек: сколько их видно, столько в ней и задач (больше трёх — три), у пустой — одна бледная с нулём. Картинка немая:
 * название, число и подсказку говорит подпись стопки.
 */
export function TaskPilePicture({ tone, count, number }: Readonly<{
  tone: PileTone;
  count: number;
  /** Что написано на верхней карточке; null — отметка «сделано». */
  number: string | null;
}>) {
  return (
    <svg viewBox="0 0 118 104" aria-hidden="true" focusable="false" className="v3-folder v3-pile mx-auto h-24 w-auto max-w-full" data-tone={tone} data-empty={count === 0 ? "" : undefined}>
      {count > 2 ? <rect x="27" y="10" width="68" height="68" rx="14" transform="rotate(11 61 44)" className="v3-pile-back" /> : null}
      {count > 1 ? <rect x="24" y="12" width="68" height="68" rx="14" transform="rotate(-7 58 46)" className="v3-pile-middle" /> : null}
      <rect {...FRONT} height="72" className="v3-pile-front" />
      <path d="M24 32a15 15 0 0 1 15-15h42a15 15 0 0 1 15 15v2a9 9 0 0 1-9 9H33a9 9 0 0 1-9-9z" className="v3-pile-sheen" />
      {number === null ? <path d="m45 55 11 11 20-22" className="v3-pile-check" /> : (
        <text x="60" y="66" className="v3-pile-number" data-long={number.length > 3 ? "" : undefined}>{number}</text>
      )}
    </svg>
  );
}
