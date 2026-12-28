"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";

import { useBroadcast } from "@/components/staff/pipeline-next/broadcast/broadcast-context";
import { pickedLead } from "@/components/staff/pipeline-next/broadcast/BroadcastCardParts";
import { PipelineBoardGrid } from "@/components/staff/pipeline-next/PipelineBoardGrid";
import { PipelineColumn } from "@/components/staff/pipeline-next/PipelineColumn";
import { OwnerToneProvider } from "@/components/staff/pipeline-next/OwnerDot";
import { ownerToneOrder } from "@/components/staff/pipeline-next/owner-tone";
import { PipelineNoResults } from "@/components/staff/pipeline-next/PipelineNoResults";
import { UnsortedColumn } from "@/components/staff/pipeline-next/UnsortedColumn";
import { boardColumns, boardHrefOf, COLUMN_STEP } from "@/components/staff/pipeline-next/pipeline-next-model";
import type { PipelineLead, PipelineStage, PipelineStageKey } from "@/components/staff/pipeline-next/types";
import type { PlatformSalesOwnerOption } from "@/lib/platform-sales-contract";
import { pipelineReturnHref, withPipelineReturn } from "@/lib/v3/pipeline-return";
import type { SalesUnsorted } from "@/lib/v3/sales-unsorted";
import { pipelineWords } from "@/lib/v3/wording";

const CLOSED_HREF = "/pipeline?view=closed";

/**
 * Доска «Воронки продаж» нового вида: колонки этапов. Нажатие на лида открывает его карточку (решение владельца 28.12.2026: боковой панели
 * нет); «← Воронка продаж» и «Назад» возвращают с теми же фильтрами и `?lead=` — доска отмечает этого лида и листается к нему. Один этап
 * выбирают в «Фильтрах» (`?stage=`). Этап и следующее действие меняют в карточке, перетаскивания в продажах нет.
 */
export function PipelineBoardNext({ stages, leads, ownerOptions, handedExpanded, filteredStage, showOwner, today, unsorted = null, trailing }: Readonly<{
  stages: readonly PipelineStage[];
  leads: readonly PipelineLead[];
  ownerOptions: readonly PlatformSalesOwnerOption[];
  handedExpanded: boolean;
  filteredStage: PipelineStageKey | "all";
  showOwner: boolean;
  today: string;
  /** «Неразобранное»: колонка перед этапами; `null` — роли не положена или фильтры её убрали. */
  unsorted?: (SalesUnsorted & Readonly<{ requestIds: Readonly<Record<string, string>> }>) | null;
  /** Колонка после последнего этапа («Проваленные», 28.12.2026). */
  trailing?: ReactNode;
}>) {
  const search = useSearchParams();
  const pathname = usePathname() ?? "/pipeline";
  const rootRef = useRef<HTMLDivElement>(null);
  const broadcast = useBroadcast();
  const selectedId = search?.get("lead") ?? null;
  const href = (patch: Readonly<Record<string, string | null>>) => boardHrefOf(pathname, search?.toString() ?? "", patch);
  // Сколько карточек открыто в каждой рабочей колонке «Всех этапов» (сверх первых 20); «Показать ещё» ставит фокус на первую новую.
  const [shown, setShown] = useState<Readonly<Partial<Record<string, number>>>>({});
  // Неразобранные стоят в своей колонке, а не второй раз в «Лид распределён» (админ видит их и среди лидов).
  const waiting = new Set(unsorted?.rows.map((row) => row.leadId));
  // Цвет ответственного — по месту в списке ответственных продаж и тех, кто уже ведёт лиды на доске: у двух людей цвета не совпадают.
  const toneOrder = ownerToneOrder([...ownerOptions.map((option) => option.membershipId),
    ...leads.flatMap((lead) => (lead.workflow.currentOwnerMembershipId ? [lead.workflow.currentOwnerMembershipId] : []))]);
  const columns = boardColumns(stages, leads.filter((lead) => !waiting.has(lead.id)), filteredStage, handedExpanded, shown, selectedId);
  const showMore = (key: string, before: number) => {
    setShown((current) => ({ ...current, [key]: before + COLUMN_STEP }));
    requestAnimationFrame(() => rootRef.current?.querySelectorAll<HTMLElement>(`[data-stage="${key}"] a[data-lead-link]`)[before]?.focus());
  };
  // Поиск ничего не нашёл на видимой доске: одно пустое состояние вместо «Нет лидов» в каждой колонке. Сервер применяет поиск
  // вместе со сроком, назначением и ответственным — если выбраны и они, так и сказано, а сброс снимает всё сразу.
  const query = search?.get("q")?.trim() ?? "";
  const filtered = ["due", "assignment", "owner"].some((key) => { const value = search?.get(key)?.trim(); return Boolean(value) && value !== "all"; });
  const noResults = query !== "" && !unsorted?.total && columns.every((column) => column.inStage.length === 0);
  // Переданных нет в «Всех этапах» — у них свой пункт в «Фильтрах» и своя ссылка (слова и остальные ссылки — в `PipelineNoResults`).
  const handedFound = noResults && filteredStage !== "handed_off" && leads.some((lead) => lead.stageKey === "handed_off");
  const resetHref = href({ q: null, stage: null, due: null, assignment: null, owner: null, lead: null });
  // `?lead=` указывает на лида, которого на доске нет. С поиском или фильтрами он мог просто не подойти под них.
  const leadMissing = selectedId !== null && !leads.some((lead) => lead.id === selectedId);
  const readFiltered = query !== "" || filtered;

  // Пришли с `?lead=` («← Воронка продаж», «Назад»): колонки листаются внутри доски, и переход их положение не хранит.
  const arrivedAt = useRef(selectedId);
  useEffect(() => {
    const link = arrivedAt.current ? rootRef.current?.querySelector<HTMLElement>(`a[data-lead-link="${CSS.escape(arrivedAt.current)}"]`) : null;
    // Лида и так видно — доска не сдвигается; иначе ровно настолько, чтобы он показался.
    link?.closest("[data-lead-id]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    link?.focus({ preventScroll: true });
  }, []);

  // Карточка лида с возвратом на эту доску и к этому лиду.
  const cardHref = (lead: PipelineLead) => {
    const here = new URLSearchParams(search?.toString());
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
    window.history.replaceState(null, "", href({ lead: lead.id }));
  };

  return (
    <div ref={rootRef} className="grid min-w-0 gap-4">
      {leadMissing ? (
        <p role="status" className="flex flex-wrap items-center gap-x-3 t-body-compact text-fg-2" data-testid="v3-pipeline-lead-missing">
          {readFiltered ? pipelineWords.leadFiltered : pipelineWords.leadMissing}
          <Link href={readFiltered ? resetHref : CLOSED_HREF} className="inline-flex min-h-11 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg">{readFiltered ? pipelineWords.showAll : pipelineWords.closedLink}</Link>
        </p>
      ) : null}
      {noResults ? <PipelineNoResults query={query} filtered={filtered} stage={filteredStage} leads={leads} handedFound={handedFound} href={href} resetHref={resetHref} />
      : <OwnerToneProvider order={toneOrder}><PipelineBoardGrid focus={filteredStage} columns={columns.length + (unsorted ? 1 : 0) + (trailing ? 1 : 0)} chips={readFiltered || Boolean(search?.get("stage"))}>
        {unsorted ? <UnsortedColumn unsorted={unsorted} requestIds={unsorted.requestIds} today={today} /> : null}
        {columns.map((column) => (
          <PipelineColumn key={column.stage.key} column={column} spread={filteredStage !== "all"} selectedId={selectedId} showOwner={showOwner} today={today}
            hrefFor={cardHref} openLead={openLead} handedExpanded={handedExpanded}
            handedHref={(expanded) => href({ handed: expanded ? "all" : null })}
            onMore={() => showMore(column.stage.key, column.visible.length)} stageHref={href({ stage: column.stage.key, lead: null })} />
        ))}
        {trailing}
      </PipelineBoardGrid></OwnerToneProvider>}
    </div>
  );
}
