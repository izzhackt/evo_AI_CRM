"use client";

import Link from "next/link";
import { useRef, useState, type MouseEvent } from "react";

import { StatusChip } from "@/components/staff/blocks/StatusChip";
import { BOARD_CARD_CLASS } from "@/components/staff/board/Board";
import { plural } from "@/components/staff/marketing-next/marketing-next-format";
import { COLUMN_STEP, columnLimit, leadCreatedWord } from "@/components/staff/pipeline-next/pipeline-next-model";
import { COLUMNS, GRID, STAGE_LIST_STEP } from "@/components/staff/pipeline-next/PipelineStageList";
import { B2B_KIND_LABELS, B2B_TODO_LABELS, b2bHref, type B2bFunnelColumn, type B2bFunnelPartner } from "@/lib/v3/b2b";
import { pipelineReturnHref, withPipelineReturn } from "@/lib/v3/pipeline-return";

export const partnersWord = (count: number) => plural(count, "партнёр", "партнёра", "партнёров");

/** Партнёры колонки «Сотрудничество» (владелец 01.01.2027): не лиды — их не тащат, не выбирают в рассылку и не считают. */
export type ColumnPartners = Readonly<{
  cards: readonly B2bFunnelPartner[] | "failed";
  selectedId: string | null;
  today: string;
  hrefFor: (partner: B2bFunnelPartner) => string;
  openPartner: (partner: B2bFunnelPartner) => (event: MouseEvent<HTMLAnchorElement>) => void;
}>;

/**
 * Партнёры для колонки: карточка открывает «Партнёры» с возвратом на эту доску и к этой карточке (`?partner=`). `search` —
 * параметры доски, `boardHref` — адрес доски с изменёнными параметрами.
 */
/** Пустой поиск по лидам не прячет доску, пока в колонке есть партнёры или пометка, что они не прочитались. */
export const keepsBoard = (partners: ColumnPartners | undefined) => partners !== undefined && (partners.cards === "failed" || partners.cards.length > 0);

export function columnPartners(cards: B2bFunnelColumn, search: string, today: string,
  boardHref: (patch: Readonly<Record<string, string | null>>) => string): ColumnPartners | undefined {
  if (cards === null) return undefined;
  return {
    cards, today,
    selectedId: new URLSearchParams(search).get("partner"),
    hrefFor: (partner) => {
      const here = new URLSearchParams(search);
      here.delete("lead");
      here.set("partner", partner.id);
      return withPipelineReturn(b2bHref({ partner: partner.id }), pipelineReturnHref(here));
    },
    openPartner: (partner) => (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      // «Назад» по истории вернёт на доску с этой карточкой, как «← Воронка продаж» в «Партнёрах».
      window.history.replaceState(null, "", boardHref({ partner: partner.id, lead: null }));
    },
  };
}

const LINK = "text-fg after:absolute after:inset-0 after:rounded-ctl";
const MORE = "flex min-h-11 w-full items-center justify-center rounded-ctl border border-border bg-surface t-item text-fg-2 hover:bg-surface-2 hover:text-fg";

/**
 * Карточки (колонка «Всех этапов») или строки (один этап) партнёров, над лидами: сначала ждущие ответа. Первые 20 карточек или 50
 * строк, дальше «Показать ещё»; партнёр из `?partner=` виден всегда. Нажатие открывает его в «Партнёрах».
 */
export function PipelinePartners({ cards, selectedId, today, hrefFor, openPartner, rows }: ColumnPartners & Readonly<{ rows: boolean }>) {
  const listRef = useRef<HTMLUListElement>(null);
  const step = rows ? STAGE_LIST_STEP : COLUMN_STEP;
  const [shown, setShown] = useState(step);
  if (cards === "failed") {
    return <p className="t-meta px-1.5 py-1 text-fg-2" data-testid="v3-pipeline-partners-failed">Партнёры не загрузились — обновите страницу.</p>;
  }
  if (cards.length === 0) return null;
  const selectedAt = cards.findIndex((partner) => partner.id === selectedId);
  const limit = rows ? Math.max(shown, selectedAt + 1) : columnLimit(cards, shown, selectedId);
  const visible = cards.slice(0, limit);
  const hidden = cards.length - visible.length;
  const more = () => {
    setShown(limit + step);
    requestAnimationFrame(() => listRef.current?.querySelectorAll<HTMLElement>("a[data-partner-link]")[limit]?.focus());
  };
  return (
    <div className="@container min-w-0">
      <ul ref={listRef} className={rows ? "divide-y divide-border rounded-ctl border border-border bg-surface" : "flex flex-col gap-1.5"} aria-label="Партнёры">
        {visible.map((partner) => {
          const selected = partner.id === selectedId;
          const name = (
            <Link href={hrefFor(partner)} prefetch={false} draggable={false} onClick={openPartner(partner)} title={partner.name}
              data-partner-link={partner.id} className={`t-item line-clamp-2 min-w-min max-w-max flex-auto [overflow-wrap:anywhere] ${LINK}`}>
              {partner.name}
            </Link>
          );
          const from = [B2B_KIND_LABELS[partner.kind], partner.country].filter(Boolean).join(", ");
          const date = partner.lastAt ? (
            <time dateTime={partner.lastAt} className="ms-auto shrink-0 whitespace-nowrap t-meta text-fg-3">{leadCreatedWord(partner.lastAt, today)}</time>
          ) : null;
          const waits = partner.waiting ? <StatusChip label={B2B_TODO_LABELS.reply} tone="warn" size="sm" /> : null;
          return rows ? (
            <li key={partner.id} data-testid="v3-pipeline-partner" data-partner-id={partner.id} aria-current={selected ? "true" : undefined}
              className={`relative grid min-h-12 gap-0.5 px-3 py-2 hover:bg-surface-2 aria-[current=true]:bg-surface-2 ${GRID} ${COLUMNS.withOwner}`}>
              <span className="flex min-w-0">{name}</span>
              <span className="flex min-w-0 items-center gap-2 t-body-compact text-fg-2"><span className="min-w-0 truncate">{from}</span>{waits}</span>
              <span className="flex min-w-0">{date}</span>
            </li>
          ) : (
            <li key={partner.id}>
              <article data-testid="v3-pipeline-partner" data-partner-id={partner.id} aria-current={selected ? "true" : undefined}
                className={`${BOARD_CARD_CLASS} grid min-h-11 gap-0.5 aria-[current=true]:border-control-edge aria-[current=true]:bg-surface-2`}>
                <p className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2">{name}{date}</p>
                <p className="flex min-w-0 items-end justify-between gap-2 t-label text-fg-2"><span className="min-w-0 [overflow-wrap:anywhere]">{from}</span>{waits}</p>
              </article>
            </li>
          );
        })}
      </ul>
      {hidden > 0 ? (
        <button type="button" onClick={more} className={`mt-1.5 ${MORE}`}>Показать ещё {plural(Math.min(step, hidden), "партнёра", "партнёра", "партнёров")}</button>
      ) : null}
    </div>
  );
}
