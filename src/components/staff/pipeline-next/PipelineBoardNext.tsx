"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type MouseEvent } from "react";

import { LeadSheetNext } from "@/components/staff/pipeline-next/LeadSheetNext";
import { PipelineBoardGrid } from "@/components/staff/pipeline-next/PipelineBoardGrid";
import { PipelineClosedNotice, type ClosedNotice } from "@/components/staff/pipeline-next/PipelineClosedNotice";
import { PipelineColumn } from "@/components/staff/pipeline-next/PipelineColumn";
import { OwnerToneProvider } from "@/components/staff/pipeline-next/OwnerDot";
import { ownerToneOrder } from "@/components/staff/pipeline-next/owner-tone";
import { PipelineNoResults } from "@/components/staff/pipeline-next/PipelineNoResults";
import { UnsortedColumn } from "@/components/staff/pipeline-next/UnsortedColumn";
import { boardColumns, boardHrefOf, COLUMN_STEP, decisionStages, leadLabel } from "@/components/staff/pipeline-next/pipeline-next-model";
import type { PipelineLead, PipelineStage, PipelineStageKey } from "@/components/staff/pipeline-next/types";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import type { LeadClosureReceipt } from "@/lib/platform-closure-contract";
import type { PlatformSalesOwnerOption } from "@/lib/platform-sales-contract";
import { pipelineReturnHref } from "@/lib/v3/pipeline-return";
import type { SalesUnsorted } from "@/lib/v3/sales-unsorted";
import { pipelineWords } from "@/lib/v3/wording";

const CLOSED_HREF = "/pipeline?view=closed";

/** Панель открывается без запроса к серверу, но остаётся в адресе (`?lead=`): обычный переход (колесо, Ctrl) не перехватываем. */
function pushState(event: MouseEvent<HTMLAnchorElement>, href: string): boolean {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  event.preventDefault();
  window.history.pushState(null, "", href);
  return true;
}

/**
 * Доска «Воронки продаж» нового вида: колонки этапов и панель лида. Один этап выбирают в «Фильтрах» (`?stage=`). Чтения, права, команды,
 * адреса (`stage`, `lead`, `handed`, фильтры) и request_id — те же, что у прежней доски (`Pipeline.tsx`); перетаскивания в продажах
 * нет (этап меняет форма решения в панели), поэтому и здесь его нет.
 */
export function PipelineBoardNext({ stages, leads, ownerOptions, ownerOptionsHaveMore, actor, actorMembershipId, requestIds, handedExpanded, filteredStage, showOwner, today, unsorted = null }: Readonly<{
  stages: readonly PipelineStage[];
  leads: readonly PipelineLead[];
  ownerOptions: readonly PlatformSalesOwnerOption[];
  ownerOptionsHaveMore: boolean;
  actor: ActivePlatformActor;
  actorMembershipId: string;
  requestIds: Readonly<Record<string, string>>;
  handedExpanded: boolean;
  filteredStage: PipelineStageKey | "all";
  showOwner: boolean;
  today: string;
  /** «Неразобранное»: колонка перед этапами; `null` — роли не положена или фильтры её убрали. */
  unsorted?: (SalesUnsorted & Readonly<{ requestIds: Readonly<Record<string, string>> }>) | null;
}>) {
  const search = useSearchParams();
  const pathname = usePathname() ?? "/pipeline";
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const [closed, setClosed] = useState<ClosedNotice | null>(null);
  const [saved, setSaved] = useState<Readonly<{ leadId: string; version: string }> | null>(null);
  const selectedId = search?.get("lead") ?? null;
  const selected = leads.find((lead) => lead.id === selectedId) ?? null;
  // Панель держит последнего лида, пока закрывается: пустая шапка не мигает.
  const [last, setLast] = useState<PipelineLead | null>(selected);
  if (selected && selected !== last) setLast(selected);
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
  const stageOf = (lead: PipelineLead | null) => stages.find((stage) => stage.key === lead?.stageKey);
  const closedHere = closed !== null && !closed.reopened && closed.receipt.leadId === last?.workflow.leadId;
  // Поиск ничего не нашёл на видимой доске: одно пустое состояние вместо «Нет лидов» в каждой колонке. Сервер применяет поиск
  // вместе со сроком, назначением и ответственным — если выбраны и они, так и сказано, а сброс снимает всё сразу.
  const query = search?.get("q")?.trim() ?? "";
  const filtered = ["due", "assignment", "owner"].some((key) => { const value = search?.get(key)?.trim(); return Boolean(value) && value !== "all"; });
  const noResults = query !== "" && !unsorted?.total && columns.every((column) => column.inStage.length === 0);
  // Переданных нет в «Всех этапах» — у них свой пункт в «Фильтрах» и своя ссылка (слова и остальные ссылки — в `PipelineNoResults`).
  const handedFound = noResults && filteredStage !== "handed_off" && leads.some((lead) => lead.stageKey === "handed_off");
  const resetHref = href({ q: null, stage: null, due: null, assignment: null, owner: null, lead: null });
  // `?lead=` указывает на лида, которого на доске нет. С поиском или фильтрами он мог просто не подойти под них.
  const leadMissing = selectedId !== null && selected === null && !closedHere;
  const readFiltered = query !== "" || filtered;

  useEffect(() => {
    if (closed) noticeRef.current?.focus();
  }, [closed]);

  const closePanel = () => {
    setSaved(null);
    if (search?.get("lead")) window.history.pushState(null, "", href({ lead: null }));
  };
  const returnFocus = (event: Event) => {
    event.preventDefault();
    if (closedHere || !last) return;
    // Лида на доске уже нет (другой этап или фильтр) — фокус на «Фильтры»: там выбирают, что показать.
    (rootRef.current?.querySelector<HTMLElement>(`[data-lead-link="${CSS.escape(last.id)}"]`) ?? document.querySelector<HTMLElement>('[data-testid="list-filters"]'))?.focus();
  };
  const leadClosed = (lead: PipelineLead, receipt: LeadClosureReceipt) => {
    setClosed({ name: leadLabel(lead), receipt, reopened: false });
    closePanel();
    router.refresh();
  };
  const dismissNotice = () => {
    setClosed(null);
    [...(rootRef.current?.querySelectorAll<HTMLElement>("a[data-lead-link]") ?? [])].find((element) => element.getClientRects().length > 0)?.focus();
  };
  const openLead = (lead: PipelineLead) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (pushState(event, href({ lead: lead.id })) && saved?.leadId !== lead.id) setSaved(null);
  };

  return (
    <div ref={rootRef} className="grid min-w-0 gap-4">
      {closed ? <PipelineClosedNotice ref={noticeRef} notice={closed} onDismiss={dismissNotice}
        onReopened={() => { setClosed((notice) => (notice ? { ...notice, reopened: true } : notice)); router.refresh(); }} /> : null}
      {leadMissing ? (
        <p role="status" className="flex flex-wrap items-center gap-x-3 t-body-compact text-fg-2" data-testid="v3-pipeline-lead-missing">
          {readFiltered ? pipelineWords.leadFiltered : pipelineWords.leadMissing}
          <Link href={readFiltered ? resetHref : CLOSED_HREF} className="inline-flex min-h-11 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg">{readFiltered ? pipelineWords.showAll : pipelineWords.closedLink}</Link>
        </p>
      ) : null}
      {noResults ? <PipelineNoResults query={query} filtered={filtered} stage={filteredStage} leads={leads} handedFound={handedFound} href={href} resetHref={resetHref} />
      : <OwnerToneProvider order={toneOrder}><PipelineBoardGrid focus={filteredStage} columns={columns.length + (unsorted ? 1 : 0)} chips={readFiltered}>
        {unsorted ? <UnsortedColumn unsorted={unsorted} requestIds={unsorted.requestIds} today={today} /> : null}
        {columns.map((column) => (
          <PipelineColumn key={column.stage.key} column={column} spread={filteredStage !== "all"} selectedId={selectedId} showOwner={showOwner} today={today}
            hrefFor={(lead) => href({ lead: lead.id })} openLead={openLead} handedExpanded={handedExpanded}
            handedHref={(expanded) => href({ handed: expanded ? "all" : null })}
            onMore={() => showMore(column.stage.key, column.visible.length)} stageHref={href({ stage: column.stage.key, lead: null })} />
        ))}
      </PipelineBoardGrid></OwnerToneProvider>}
      {last ? (
        <LeadSheetNext lead={last} open={selected !== null} today={today} stage={stageOf(last)} workflowStages={decisionStages(stages)} ownerOptions={ownerOptions}
          ownerOptionsHaveMore={ownerOptionsHaveMore} actor={actor} actorMembershipId={actorMembershipId} requestId={requestIds[last.id] ?? ""}
          returnTo={pipelineReturnHref(search)} saved={saved?.leadId === last.id && saved.version !== last.workflow.workflowVersion}
          onClose={closePanel} onSaved={() => setSaved({ leadId: last.id, version: last.workflow.workflowVersion })}
          onLeadClosed={(receipt) => leadClosed(last, receipt)} onCloseAutoFocus={returnFocus} />
      ) : null}
    </div>
  );
}
