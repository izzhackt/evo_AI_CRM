import Link from "next/link";
import { ArrowUpIcon, ChevronRightIcon } from "lucide-react";

import { StatusChip } from "@/components/staff/blocks/StatusChip";
import { pluralRu } from "@/lib/v3/ai-agents-view";

import type { HubRow } from "./hub-model";
import { NextHubStatus, NextHubTile } from "./NextHubParts";

/** Цель 44 px вокруг пилюли 34 px (как на холсте): нажимается вся высота, рисуется пилюля. */
const TARGET = "relative z-10 inline-flex min-h-11 items-center rounded-full";
const PILL = "inline-flex h-[34px] items-center gap-1.5 whitespace-nowrap rounded-full t-label";

/** Действие строки на компьютере: «Поручить» (появляется под курсором и фокусом), у ошибки — «Посмотреть». */
function RowAction({ row }: Readonly<{ row: HubRow }>) {
  if (row.askHref) {
    return (
      <Link href={row.askHref} className={`v3-aia-ask ${TARGET}`} data-testid={`v3-aia-ask-${row.key}`}>
        <span className={`${PILL} bg-fg ps-3 pe-3.5 text-surface transition-colors duration-150 hover:bg-fg-2 motion-reduce:transition-none`}>
          <ArrowUpIcon aria-hidden="true" className="size-3.5" strokeWidth={2.25} />
          Поручить<span className="sr-only">: {row.title}</span>
        </span>
      </Link>
    );
  }
  if (row.errorHref) {
    return (
      <Link href={row.errorHref} className={TARGET} data-testid={`v3-aia-error-${row.key}`}>
        <span className={`${PILL} border border-border-strong bg-surface px-3.5 text-fg hover:bg-surface-2`}>
          Посмотреть<span className="sr-only"> ошибку: {row.title}</span>
        </span>
      </Link>
    );
  }
  return <span />;
}

/**
 * Строка агента на хабе v2 (холст владельца 27.11.2026): плитка, имя (ссылка на «Обзор» на всю строку), «Авто», что делает
 * или когда работал, состояние словом, «Поручить», «N ждут», шеврон. Компьютер — сетка из шести колонок (`@2xl`), телефон —
 * плитка, имя и одна строка «состояние · когда», справа число ждущих. Рамка фокуса — у всей строки (`.v3-queue-row`).
 * Колонки состояния и «N ждут» не уже холста, но и не уже своего слова: «Остановлен по лимиту» и «Нужно внимание» не
 * наезжают на «Поручить», уступает имя.
 */
export function NextHubRow({ row, divider }: Readonly<{ row: HubRow; divider: boolean }>) {
  const waitingWord = pluralRu(row.waiting, ["ждёт", "ждут", "ждут"]);
  return (
    <li
      data-testid={`v3-aia-row-${row.key}`}
      className="v3-queue-row group/row relative flex min-h-[66px] items-center gap-3 px-4 py-[11px] transition-colors duration-150 hover:bg-bg motion-reduce:transition-none @2xl:grid @2xl:min-h-[72px] @2xl:grid-cols-[2.5rem_minmax(0,1fr)_minmax(6.25rem,max-content)_7.5rem_minmax(4.25rem,max-content)_1.125rem] @2xl:gap-x-4 @2xl:py-0 @2xl:ps-[1.125rem] @2xl:pe-4"
    >
      {divider ? <span aria-hidden="true" className="absolute inset-x-0 top-0 ms-[4.25rem] h-px bg-border @2xl:ms-[4.625rem]" /> : null}
      <NextHubTile glyph={row.glyph} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <Link href={row.href} data-queue-open="" className="truncate t-section text-fg after:absolute after:inset-0">{row.title}</Link>
          {row.unsynced ? (
            <span className="shrink-0" data-testid={`v3-aia-unsynced-${row.key}`}>
              <StatusChip
                label="Не синхронизирован"
                tone={row.unsynced.reason ? "danger" : "warn"}
                title={row.unsynced.reason ?? "Изменения ещё не отправлены в Claude"}
              />
              <span className="sr-only">: {row.unsynced.reason ?? "изменения ещё не отправлены в Claude"}</span>
            </span>
          ) : null}
          {row.auto ? (
            <span className="shrink-0" data-testid={`v3-aia-auto-${row.key}`}>
              <StatusChip label="Авто" tone="warn" title="Агент сам пишет клиентам без одобрения" />
              <span className="sr-only">: пишет клиентам без одобрения</span>
            </span>
          ) : null}
        </span>
        <span className="hidden truncate t-body-compact text-fg-3 @2xl:block" data-testid={`v3-aia-line-${row.key}`}>{row.line}</span>
        <span className="flex min-w-0 items-center gap-[5px] t-body-compact text-fg-3 @2xl:hidden">
          {row.status ? <NextHubStatus status={row.status} compact /> : null}
          <span className="truncate">{row.status ? (row.tail ? `· ${row.tail}` : "") : row.line}</span>
        </span>
      </span>
      <span className="hidden @2xl:flex">{row.status ? <NextHubStatus status={row.status} /> : null}</span>
      <span className="hidden justify-self-end @2xl:flex"><RowAction row={row} /></span>
      {row.waiting > 0 ? (
        <>
          <span className="hidden h-6 items-center gap-1 justify-self-end rounded-full bg-surface-2 px-2.5 t-caption whitespace-nowrap text-fg tabular-nums @2xl:inline-flex">
            {row.waiting}<span className="text-fg-2">{waitingWord}</span><span className="sr-only"> решения</span>
          </span>
          <span className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-fg px-1.5 t-caption text-surface tabular-nums @2xl:hidden">
            {row.waiting}<span className="sr-only"> {waitingWord} решения</span>
          </span>
        </>
      ) : <span className="hidden @2xl:block" />}
      <ChevronRightIcon
        aria-hidden="true"
        className="size-4 shrink-0 justify-self-end text-fg-3 transition-transform duration-150 group-hover/row:translate-x-[3px] motion-reduce:transition-none motion-reduce:group-hover/row:translate-x-0 @2xl:size-[18px]"
      />
    </li>
  );
}
