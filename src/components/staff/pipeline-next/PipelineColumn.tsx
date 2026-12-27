import Link from "next/link";
import type { MouseEvent } from "react";

import { BoardColumnCard } from "@/components/staff/board-next/BoardColumnCard";
import { BOARD_EMPTY } from "@/components/staff/board/Board";
import { BroadcastStageRow } from "@/components/staff/pipeline-next/broadcast/BroadcastColumnParts";
import { LeadCardNext } from "@/components/staff/pipeline-next/LeadCardNext";
import { PipelineColumnHead } from "@/components/staff/pipeline-next/PipelineColumnHead";
import { PipelineStageList } from "@/components/staff/pipeline-next/PipelineStageList";
import { COLUMN_STEP, HANDED_VISIBLE_LIMIT, leadDueWord, type StageColumn } from "@/components/staff/pipeline-next/pipeline-next-model";
import type { PipelineLead } from "@/components/staff/pipeline-next/types";
import { cn } from "@/lib/utils";

const MORE_LINK = "flex min-h-11 items-center px-1.5 t-item text-fg-2 underline underline-offset-4 hover:text-fg";

/**
 * Колонка этапа. «Все этапы» (25.12.2026, как в amoCRM): шапка `PipelineColumnHead`, под ней карточки прямо на столе, без общей рамки.
 * Один этап — карточка набора (`BoardColumnCard`) с названием и числом. Замка «Есть условия» у «Лид квалифицирован» больше нет
 * (25.11): он остался от передачи из карточки, а нынешняя передача — запись в «Отчёте продаж» (миграции 174 и 181) — этап не проверяет. С фокусом на
 * этапе карточки лежат сеткой (240 px и больше), иначе в колонку шириной с одну карточку. У «Переданных» — последние
 * 20 и «Показать все N» (тот же адрес `?handed=all`, что у прежней доски). Рабочие колонки «Всех этапов» — первые 20 (`columnLimit`),
 * «Показать ещё 20» и «Весь этап · N» — этап одним списком.
 */
export function PipelineColumn({ column, spread, selectedId, showOwner, today, hrefFor, openLead, handedExpanded, handedHref, onMore, stageHref }: Readonly<{
  column: StageColumn;
  spread: boolean;
  selectedId: string | null;
  showOwner: boolean;
  today: string;
  hrefFor: (lead: PipelineLead) => string;
  openLead: (lead: PipelineLead) => (event: MouseEvent<HTMLAnchorElement>) => void;
  handedExpanded: boolean;
  handedHref: (expanded: boolean) => string;
  /** Рабочая колонка «Всех этапов»: ещё 20 карточек этого этапа. */
  onMore: () => void;
  /** Адрес одного этапа — весь этап списком. */
  stageHref: string;
}>) {
  const { stage, inStage, visible } = column;
  const more = stage.terminal && visible.length < inStage.length;
  const less = stage.terminal && handedExpanded && inStage.length > HANDED_VISIBLE_LIMIT;
  const hidden = stage.terminal ? 0 : inStage.length - visible.length;
  // В «Всех этапах» шапки колонок лежат в одной общей строке сетки доски (subgrid, 15.11.2026): название в две строки делает выше все
  // шапки ряда, и списки всех колонок начинаются на одной линии.
  const rows = spread ? undefined : "grid content-start gap-2 @[43.75rem]:row-span-2 @[43.75rem]:grid-rows-subgrid";
  // Один рабочий этап — список строк (26.11.2026), а не сетка карточек; «Переданы» — карточки.
  const list = spread && !stage.terminal ? (
    <PipelineStageList leads={inStage} selectedId={selectedId} showOwner={showOwner} today={today} hrefFor={hrefFor} openLead={openLead} />
  ) : (
        <ul className={`flex flex-col gap-1.5 ${spread ? "@[43.75rem]:grid @[43.75rem]:grid-cols-[repeat(auto-fill,minmax(min(240px,100%),1fr))] @[43.75rem]:content-start" : ""}`}>
          {visible.map((lead) => (
            <li key={lead.id}>
              <LeadCardNext lead={lead} terminal={stage.terminal} selected={lead.id === selectedId} today={today}
                href={hrefFor(lead)} onOpen={openLead(lead)} dueWord={leadDueWord(lead, today)} />
            </li>
          ))}
          {inStage.length === 0 ? <li className="t-meta px-1.5 py-1 text-fg-3">{BOARD_EMPTY.leads}</li> : null}
          {more ? <li className="col-span-full"><Link href={handedHref(true)} prefetch={false} scroll={false} className={MORE_LINK}>Показать все {inStage.length}</Link></li> : null}
          {less ? <li className="col-span-full"><Link href={handedHref(false)} prefetch={false} scroll={false} className={MORE_LINK}>Показать последние {HANDED_VISIBLE_LIMIT}</Link></li> : null}
          {hidden > 0 ? (
            <li className="col-span-full grid gap-0.5 pt-1" data-testid="v3-pipeline-column-more">
              <button type="button" onClick={onMore} className={cn(MORE_LINK, "w-full rounded-ctl border border-border bg-surface justify-center no-underline hover:bg-surface-2")}>
                Показать ещё {Math.min(COLUMN_STEP, hidden)}<span className="sr-only"> — {stage.title}</span>
              </button>
              <Link href={stageHref} prefetch={false} scroll={false} className={cn(MORE_LINK, "justify-center")}>Весь этап · {inStage.length}</Link>
            </li>
          ) : null}
        </ul>
  );
  return (
    <section aria-label={stage.title} data-testid="v3-pipeline-column" data-stage={stage.key} className={cn("min-w-0", rows)}>
      {spread ? <BoardColumnCard title={stage.title} count={inStage.length}><BroadcastStageRow title={stage.title} leads={inStage} />{list}</BoardColumnCard>
        : <><PipelineColumnHead title={stage.title} count={inStage.length} leads={inStage} />{list}</>}
    </section>
  );
}
