import Link from "next/link";
import type { MouseEvent } from "react";

import { BoardColumnCard } from "@/components/staff/board-next/BoardColumnCard";
import { BOARD_CARD_CLASS, BOARD_EMPTY } from "@/components/staff/board/Board";
import { BroadcastStageRow } from "@/components/staff/pipeline-next/broadcast/BroadcastColumnParts";
import { DragCard, DropColumn } from "@/components/staff/pipeline-next/drag/DragCard";
import { useLeadDrag } from "@/components/staff/pipeline-next/drag/lead-drag-context";
import type { TakenLead } from "@/components/staff/pipeline-next/drag/useLeadMoves";
import { LeadCardNext } from "@/components/staff/pipeline-next/LeadCardNext";
import { PipelineColumnHead } from "@/components/staff/pipeline-next/PipelineColumnHead";
import { leadsWord } from "@/components/staff/marketing-next/marketing-next-format";
import { PipelinePartners, partnersWord, type ColumnPartners } from "@/components/staff/pipeline-next/PipelinePartners";
import { PipelineStageList } from "@/components/staff/pipeline-next/PipelineStageList";
import { COLUMN_STEP, HANDED_VISIBLE_LIMIT, leadDueWord, leadLabel, type StageColumn } from "@/components/staff/pipeline-next/pipeline-next-model";
import type { PipelineLead } from "@/components/staff/pipeline-next/types";
import { countedLeads } from "@/lib/sales-pipeline-steps";
import { cn } from "@/lib/utils";

const MORE_LINK = "flex min-h-11 items-center px-1.5 t-item text-fg-2 underline underline-offset-4 hover:text-fg";

/**
 * Колонка этапа. «Все этапы» (25.12.2026, как в amoCRM): шапка `PipelineColumnHead`, под ней карточки прямо на столе, без общей рамки.
 * Один этап — карточка набора (`BoardColumnCard`) с названием и числом. Замка «Есть условия» у «Лид квалифицирован» больше нет
 * (25.11): он остался от передачи из карточки, а нынешняя передача — запись в «Отчёте продаж» (миграции 174 и 181) — этап не проверяет. С фокусом на
 * этапе карточки лежат сеткой (240 px и больше), иначе в колонку шириной с одну карточку. У «Переданных» — последние
 * 20 и «Показать все N» (тот же адрес `?handed=all`, что у прежней доски). Рабочие колонки «Всех этапов» — первые 20 (`columnLimit`),
 * «Показать ещё 20» и «Весь этап · N» — этап одним списком. В рабочую колонку бросают карточки других этапов (28.12.2026).
 * «Сотрудничество» (01.01.2027): над лидами стоят партнёры из «Партнёров» (`partners`), в шапке оба числа.
 */
export function PipelineColumn({ column, taking, spread, selectedId, showOwner, today, hrefFor, openLead, handedExpanded, handedHref, onMore, stageHref, partners }: Readonly<{
  column: StageColumn;
  /** Лиды из «Неразобранного», брошенные сюда: сервер ещё не ответил. */
  taking: readonly TakenLead[];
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
  /** Только у «Сотрудничества» и только тому, кому «Партнёры» открыты. */
  partners?: ColumnPartners;
}>) {
  const { stage, inStage, visible } = column;
  // Числа колонки — без тестовых лидов; их карточки стоят здесь же, с меткой «Тест» (№46).
  const total = countedLeads(inStage);
  const partnerCount = partners && partners.cards !== "failed" ? partners.cards.length : null;
  const drag = useLeadDrag();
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
          {taking.map((take) => (
            <li key={take.leadId} className={BOARD_CARD_CLASS} data-testid="v3-pipeline-taking">
              <p className="t-item break-words text-fg">{take.name}</p>
              <p className="t-meta text-fg-2">Берём…</p>
            </li>
          ))}
          {visible.map((lead) => (
            <li key={lead.id}>
              <DragCard id={lead.id} source={{ kind: "lead", lead }} name={leadLabel(lead)} enabled={Boolean(drag?.enabled) && !stage.terminal && !drag?.busy(lead.id)}>
                <LeadCardNext lead={lead} terminal={stage.terminal} selected={lead.id === selectedId} today={today}
                  href={hrefFor(lead)} onOpen={openLead(lead)} dueWord={leadDueWord(lead, today)} />
              </DragCard>
            </li>
          ))}
          {inStage.length === 0 && taking.length === 0 && !partnerCount ? <li className="t-meta px-1.5 py-1 text-fg-3">{BOARD_EMPTY.leads}</li> : null}
          {more ? <li className="col-span-full"><Link href={handedHref(true)} prefetch={false} scroll={false} className={MORE_LINK}>Показать все {total}</Link></li> : null}
          {less ? <li className="col-span-full"><Link href={handedHref(false)} prefetch={false} scroll={false} className={MORE_LINK}>Показать последние {HANDED_VISIBLE_LIMIT}</Link></li> : null}
          {hidden > 0 ? (
            <li className="col-span-full grid gap-0.5 pt-1" data-testid="v3-pipeline-column-more">
              <button type="button" onClick={onMore} className={cn(MORE_LINK, "w-full rounded-ctl border border-border bg-surface justify-center no-underline hover:bg-surface-2")}>
                Показать ещё {Math.min(COLUMN_STEP, hidden)}<span className="sr-only"> — {stage.title}</span>
              </button>
              <Link href={stageHref} prefetch={false} scroll={false} className={cn(MORE_LINK, "justify-center")}>Весь этап · {total}</Link>
            </li>
          ) : null}
        </ul>
  );
  // Партнёры и лиды — один блок под шапкой: у колонки всего две строки общей сетки доски (шапка и список).
  const body = partners ? (
    <div className="grid min-w-0 content-start gap-1.5"><PipelinePartners {...partners} rows={spread && !stage.terminal} />{list}</div>
  ) : list;
  return (
    <DropColumn stage={stage} className={cn("min-w-0", rows)}>
      {spread ? (
        <BoardColumnCard title={stage.title} count={partnerCount === null ? total : `${leadsWord(total)}, ${partnersWord(partnerCount)}`}>
          <BroadcastStageRow title={stage.title} leads={inStage} />{body}
        </BoardColumnCard>
      ) : <><PipelineColumnHead title={stage.title} count={total} leads={inStage} partners={partnerCount} />{body}</>}
    </DropColumn>
  );
}
