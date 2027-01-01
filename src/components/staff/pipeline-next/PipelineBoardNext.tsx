"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";

import { useBroadcast } from "@/components/staff/pipeline-next/broadcast/broadcast-context";
import { pickedLead } from "@/components/staff/pipeline-next/broadcast/BroadcastCardParts";
import { LeadDragContext } from "@/components/staff/pipeline-next/drag/lead-drag-context";
import { LeadBoardDnd } from "@/components/staff/pipeline-next/drag/LeadBoardDnd";
import { MoveNotices } from "@/components/staff/pipeline-next/drag/MoveNotices";
import { useLeadMoves } from "@/components/staff/pipeline-next/drag/useLeadMoves";
import { PipelineBoardGrid } from "@/components/staff/pipeline-next/PipelineBoardGrid";
import { PipelineColumn } from "@/components/staff/pipeline-next/PipelineColumn";
import { columnPartners, keepsBoard } from "@/components/staff/pipeline-next/PipelinePartners";
import { OwnerToneProvider } from "@/components/staff/pipeline-next/OwnerDot";
import { ownerToneOrder } from "@/components/staff/pipeline-next/owner-tone";
import { PipelineNoResults } from "@/components/staff/pipeline-next/PipelineNoResults";
import { UnsortedColumn } from "@/components/staff/pipeline-next/UnsortedColumn";
import { boardColumns, boardHrefOf, COLUMN_STEP } from "@/components/staff/pipeline-next/pipeline-next-model";
import type { PipelineLead, PipelineStage, PipelineStageKey } from "@/components/staff/pipeline-next/types";
import type { PlatformSalesOwnerOption, PlatformSalesStage } from "@/lib/platform-sales-contract";
import type { B2bFunnelColumn } from "@/lib/v3/b2b";
import { pipelineReturnHref, withPipelineReturn } from "@/lib/v3/pipeline-return";
import type { SalesUnsorted } from "@/lib/v3/sales-unsorted";
import { pipelineWords } from "@/lib/v3/wording";

const CLOSED_HREF = "/pipeline?view=closed";

/**
 * Доска «Воронки продаж» нового вида: колонки этапов. Нажатие на лида открывает его карточку (решение владельца 28.12.2026: боковой панели
 * нет); «← Воронка продаж» и «Назад» возвращают с теми же фильтрами и `?lead=` — доска отмечает этого лида и листается к нему. Один этап
 * выбирают в «Фильтрах» (`?stage=`). Этап меняют в карточке, перетаскиванием или «⋯» на доске (владелец 28.12.2026), следующее действие — в карточке.
 */
export function PipelineBoardNext({ stages, leads: readLeads, ownerOptions, handedExpanded, filteredStage, showOwner, today, unsorted: readUnsorted = null, hiddenElsewhere = 0, canMove, trailing, partners = null }: Readonly<{
  stages: readonly PipelineStage[];
  leads: readonly PipelineLead[];
  ownerOptions: readonly PlatformSalesOwnerOption[];
  handedExpanded: boolean;
  filteredStage: PipelineStageKey | "all";
  showOwner: boolean;
  today: string;
  /** «Неразобранное»: колонка перед этапами; `null` — роли не положена, фильтры её убрали или этап не отмечен. */
  unsorted?: (SalesUnsorted & Readonly<{ requestIds: Readonly<Record<string, string>> }>) | null;
  /** Сколько неразобранных и партнёров нашлось, но не показано: этап не отмечен. Нужно пустому поиску. */
  hiddenElsewhere?: number;
  /** Право менять этапы и настоящий вход, а не просмотр чужими глазами. Каждого лида ещё раз проверяет база. Обязательное: забытое выключило бы перенос молча. */
  canMove: boolean;
  /** Колонка после последнего этапа («Проваленные», 28.12.2026); карточек она не принимает. */
  trailing?: ReactNode;
  /** Партнёры «Сотрудничества»: карточки, «не загрузились» или `null` (не положено, фильтры про лидов). */
  partners?: B2bFunnelColumn;
}>) {
  const search = useSearchParams();
  const pathname = usePathname() ?? "/pipeline";
  const rootRef = useRef<HTMLDivElement>(null);
  const broadcast = useBroadcast();
  const selectedId = search?.get("lead") ?? null;
  const { leads, unsorted, taking, error, done, busy, moveLead, takeLead } = useLeadMoves(readLeads, readUnsorted);
  const dragging = canMove && !broadcast?.picks.picking;
  const focusLead = (leadId: string) => requestAnimationFrame(() => rootRef.current?.querySelector<HTMLElement>(`a[data-lead-link="${CSS.escape(leadId)}"]`)?.focus());
  // Меню уходит вместе с карточкой в другую колонку: фокус встаёт на её имя, и после отказа тоже.
  const moveFromMenu = (lead: PipelineLead, stage: PipelineStageKey) => {
    const answered = moveLead(lead, stage as PlatformSalesStage);
    focusLead(lead.id);
    void answered.then(() => { if (document.activeElement === document.body) focusLead(lead.id); });
  };
  const href = (patch: Readonly<Record<string, string | null>>) => boardHrefOf(pathname, search?.toString() ?? "", patch);
  // Сколько карточек открыто в каждой рабочей колонке «Всех этапов» (сверх первых 20); «Показать ещё» ставит фокус на первую новую.
  const [shown, setShown] = useState<Readonly<Partial<Record<string, number>>>>({});
  // Неразобранные стоят в своей колонке, а не второй раз в «Лид распределён» (админ видит их и среди лидов).
  const waiting = new Set(readUnsorted?.rows.map((row) => row.leadId));
  // Цвет ответственного — по месту в списке ответственных продаж и тех, кто уже ведёт лиды на доске: у двух людей цвета не совпадают.
  const toneOrder = ownerToneOrder([...ownerOptions.map((option) => option.membershipId),
    ...leads.flatMap((lead) => (lead.workflow.currentOwnerMembershipId ? [lead.workflow.currentOwnerMembershipId] : []))]);
  const columns = boardColumns(stages, leads.filter((lead) => !waiting.has(lead.id)), filteredStage, handedExpanded, shown, selectedId);
  const showMore = (key: string, before: number) => {
    setShown((current) => ({ ...current, [key]: before + COLUMN_STEP }));
    requestAnimationFrame(() => rootRef.current?.querySelectorAll<HTMLElement>(`[data-stage="${key}"] a[data-lead-link]`)[before]?.focus());
  };
  const cooperation = columnPartners(broadcast?.picks.picking ? null : partners, search?.toString() ?? "", today, href); // в рассылку партнёры не идут

  // Поиск ничего не нашёл на видимой доске: одно пустое состояние вместо «Нет лидов» в каждой колонке. Сервер применяет поиск
  // вместе со сроком, назначением и ответственным — если выбраны и они, так и сказано, а сброс снимает всё сразу.
  const query = search?.get("q")?.trim() ?? "";
  const filtered = ["due", "assignment", "owner"].some((key) => { const value = search?.get(key)?.trim(); return Boolean(value) && value !== "all"; });
  const noResults = query !== "" && !unsorted?.rows.length && !unsorted?.total && columns.every((column) => column.inStage.length === 0 && !(column.stage.key === "partnership" && keepsBoard(cooperation)));
  // Переданных нет в «Всех этапах» — у них свой пункт в «Фильтрах» и своя ссылка (слова и остальные ссылки — в `PipelineNoResults`).
  const handedFound = noResults && filteredStage !== "handed_off" && leads.some((lead) => lead.stageKey === "handed_off");
  const resetHref = href({ q: null, stage: null, due: null, assignment: null, owner: null, lead: null, partner: null });
  // `?lead=` указывает на лида, которого на доске нет. С поиском или фильтрами он мог просто не подойти под них.
  const leadMissing = selectedId !== null && !leads.some((lead) => lead.id === selectedId);
  const readFiltered = query !== "" || filtered;

  // Пришли с `?lead=` или `?partner=` («← Воронка продаж», «Назад»): колонки листаются внутри доски, положение не хранится.
  const arrivedAt = useRef({ lead: selectedId, partner: search?.get("partner") ?? null });
  useEffect(() => {
    const { lead, partner } = arrivedAt.current;
    const selector = partner ? `a[data-partner-link="${CSS.escape(partner)}"]` : lead ? `a[data-lead-link="${CSS.escape(lead)}"]` : null;
    const link = selector ? rootRef.current?.querySelector<HTMLElement>(selector) : null;
    link?.closest("[data-lead-id], [data-partner-id]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    link?.focus({ preventScroll: true });
  }, []);

  // Карточка лида с возвратом на эту доску и к этому лиду.
  const cardHref = (lead: PipelineLead) => {
    const here = new URLSearchParams(search?.toString());
    here.delete("partner");
    here.set("lead", lead.id);
    return withPipelineReturn(lead.href, pipelineReturnHref(here));
  };
  const openLead = (lead: PipelineLead) => (event: MouseEvent<HTMLAnchorElement>) => {
    // Ctrl, ⌘, Shift и колесо открывают карточку в новой вкладке: эта доска остаётся как есть.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    // Выбор получателей рассылки живёт в памяти доски и пропал бы при переходе: нажатие ставит галочку, а не открывает карточку.
    if (broadcast?.picks.picking) {
      event.preventDefault();
      if (broadcast.picks.eligibility.ids.has(lead.id)) broadcast.picks.toggle(pickedLead(lead));
      return;
    }
    // «Назад» по истории вернёт на доску с этим лидом, как «← Воронка продаж» в карточке.
    window.history.replaceState(null, "", href({ lead: lead.id, partner: null }));
  };

  return (
    <div ref={rootRef} className="grid min-w-0 gap-4">
      <MoveNotices error={error} done={done} />
      {leadMissing ? (
        <p role="status" className="flex flex-wrap items-center gap-x-3 t-body-compact text-fg-2" data-testid="v3-pipeline-lead-missing">
          {readFiltered ? pipelineWords.leadFiltered : pipelineWords.leadMissing}
          <Link href={readFiltered ? resetHref : CLOSED_HREF} className="inline-flex min-h-11 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg">{readFiltered ? pipelineWords.showAll : pipelineWords.closedLink}</Link>
        </p>
      ) : null}
      {noResults ? <PipelineNoResults query={query} filtered={filtered} stage={filteredStage} leads={leads} hiddenElsewhere={hiddenElsewhere} handedFound={handedFound} href={href} resetHref={resetHref} />
      : <OwnerToneProvider order={toneOrder}><LeadDragContext value={{ enabled: dragging, stages, busy, moveFromMenu }}>
      <LeadBoardDnd boardRef={rootRef} onDrop={(item, stage) => void (item.kind === "lead" ? moveLead(item.lead, stage) : takeLead(item.lead, stage))}>
      <PipelineBoardGrid focus={filteredStage} columns={columns.length + (unsorted ? 1 : 0) + (trailing ? 1 : 0)} chips={readFiltered || Boolean(search?.get("stage"))}>
        {unsorted && readUnsorted ? <UnsortedColumn unsorted={unsorted} requestIds={readUnsorted.requestIds} today={today} /> : null}
        {columns.map((column) => (
          <PipelineColumn key={column.stage.key} column={column} taking={taking.filter((take) => take.to === column.stage.key)} spread={filteredStage !== "all"} selectedId={selectedId} showOwner={showOwner} today={today}
            hrefFor={cardHref} openLead={openLead} handedExpanded={handedExpanded}
            handedHref={(expanded) => href({ handed: expanded ? "all" : null })}
            onMore={() => showMore(column.stage.key, column.visible.length)} stageHref={href({ stage: column.stage.key, lead: null })}
            partners={column.stage.key === "partnership" ? cooperation : undefined} />
        ))}
        {trailing}
      </PipelineBoardGrid></LeadBoardDnd></LeadDragContext></OwnerToneProvider>}
    </div>
  );
}
