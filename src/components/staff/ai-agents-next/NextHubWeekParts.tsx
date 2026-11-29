import Link from "next/link";
import { ChevronRightIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import { NextHubTile } from "./NextHubParts";
import type { HubWeek, HubWeekRow, HubWeekTotal } from "./week-model";

/** Белая панель страницы — та же, что у списка «Всех агентов» (холст v2). */
export const WEEK_PANEL = "overflow-hidden rounded-[18px] border border-border bg-surface @2xl:rounded-[20px]";
const DIVIDER = "absolute inset-x-0 top-0 ms-[4.25rem] h-px bg-border @2xl:ms-[4.625rem]";
/** Число строки на компьютере: своя колонка, по правому краю — числа агентов стоят друг под другом. */
const FIGURE = "hidden justify-self-end t-body-compact whitespace-nowrap text-fg-2 tabular-nums @2xl:block";

/**
 * Три итога недели по агентам роли — запусков, без ошибок, расход: на компьютере тремя колонками (подпись над числом, как
 * «За 7 дней» на «Обзоре» агента), на телефоне строками одна под другой (подпись слева, число справа).
 */
export function NextHubWeekTotals({ totals }: Readonly<{ totals: readonly HubWeekTotal[] }>) {
  return (
    <dl className={cn(WEEK_PANEL, "grid @2xl:grid-cols-3")} data-testid="v3-aia-week-totals">
      {totals.map((total, index) => (
        <div
          key={total.label}
          className={cn(
            "flex items-center justify-between gap-4 px-4 py-3 @2xl:flex-col @2xl:items-start @2xl:justify-start @2xl:gap-1 @2xl:px-[1.125rem] @2xl:py-4",
            index > 0 && "border-t border-border @2xl:border-t-0 @2xl:border-s",
          )}
        >
          <dt className="t-caption text-fg-3">{total.label}</dt>
          <dd className="t-figure text-fg">{total.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Строка агента: плитка, имя (ссылка на «Обзор» на всю строку — там те же 7 дней по дням), когда последний запуск и три числа.
 * На компьютере числа — колонками по правому краю, на телефоне — одной строкой под именем. Рамка фокуса — у всей строки.
 */
function Row({ row, divider }: Readonly<{ row: HubWeekRow; divider: boolean }>) {
  return (
    <li
      data-testid={`v3-aia-week-row-${row.key}`}
      className="v3-queue-row group/row relative flex items-center gap-3 px-4 py-3 transition-colors duration-150 hover:bg-bg motion-reduce:transition-none @2xl:grid @2xl:min-h-[72px] @2xl:grid-cols-[2.5rem_minmax(0,1fr)_6.5rem_6.5rem_4.5rem_1.125rem] @2xl:gap-x-4 @2xl:py-0 @2xl:ps-[1.125rem] @2xl:pe-4"
    >
      {divider ? <span aria-hidden="true" className={DIVIDER} /> : null}
      <NextHubTile glyph={row.glyph} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Link href={row.href} data-queue-open="" className="truncate t-section text-fg after:absolute after:inset-0">{row.title}</Link>
        <span className="t-body-compact text-fg-2 tabular-nums @2xl:hidden">{row.runs} · {row.errors} · <span className="sr-only">расход </span>{row.spend}</span>
        <span className="truncate t-body-compact text-fg-3">{row.last}</span>
      </span>
      <span className={FIGURE}>{row.runs}</span>
      <span className={FIGURE}>{row.errors}</span>
      <span className={FIGURE}><span className="sr-only">расход </span>{row.spend}</span>
      <ChevronRightIcon
        aria-hidden="true"
        className="size-4 shrink-0 justify-self-end text-fg-3 transition-transform duration-150 group-hover/row:translate-x-[3px] motion-reduce:transition-none motion-reduce:group-hover/row:translate-x-0 @2xl:size-[18px]"
      />
    </li>
  );
}

/**
 * Агенты роли за 7 дней — одна спокойная панель строк в постоянном порядке старта; кто не запускался, — одной последней строкой
 * («Европа, ОАЭ, Турция · Запусков за 7 дней не было»), как «правил пока нет» на «Всех агентах». Без графиков и таблиц.
 */
export function NextHubWeekAgents({ rows, quiet }: Readonly<Pick<HubWeek, "rows" | "quiet">>) {
  return (
    <ul aria-label="Агенты" className={cn(WEEK_PANEL, "[&_a]:scroll-mb-[calc(var(--shell-tabbar,0px)+var(--shell-safe-bottom,0px)+1rem)]")} data-testid="v3-aia-week-agents">
      {rows.map((row, index) => <Row key={row.key} row={row} divider={index > 0} />)}
      {quiet ? (
        <li className="relative flex min-h-[66px] items-center gap-3 px-4 py-[11px] @2xl:min-h-[72px] @2xl:gap-4 @2xl:py-0 @2xl:ps-[1.125rem] @2xl:pe-4" data-testid="v3-aia-week-quiet">
          {rows.length > 0 ? <span aria-hidden="true" className={DIVIDER} /> : null}
          <span aria-hidden="true" className="size-10 shrink-0 rounded-xl border-[1.5px] border-dashed border-border-strong" />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate t-section text-fg-2">{quiet}</span>
            <span className="truncate t-body-compact text-fg-3">Запусков за 7 дней не было</span>
          </span>
        </li>
      ) : null}
    </ul>
  );
}
