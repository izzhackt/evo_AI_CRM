"use client";

import Link from "next/link";
import { useDeferredValue, type ComponentProps, type ReactNode } from "react";

import { Icon } from "@/components/icons";
import { PageShell } from "@/components/kit";
import { chosenMenus } from "@/components/staff/list-next/link-filters-model";
import { BroadcastBar } from "@/components/staff/pipeline-next/broadcast/BroadcastBar";
import { BroadcastButton } from "@/components/staff/pipeline-next/broadcast/BroadcastButton";
import { BroadcastPanel } from "@/components/staff/pipeline-next/broadcast/BroadcastPanel";
import { BroadcastProvider } from "@/components/staff/pipeline-next/broadcast/BroadcastProvider";
import { BroadcastStrip } from "@/components/staff/pipeline-next/broadcast/BroadcastStrip";
import { ClosedLeadsColumn } from "@/components/staff/pipeline-next/ClosedLeadsColumn";
import { LeadPartnersContext } from "@/components/staff/pipeline-next/LeadPartnerLink";
import { PipelineBoardNext } from "@/components/staff/pipeline-next/PipelineBoardNext";
import { ClosedNarrowedNote, PipelineChips, PipelineNoColumns } from "@/components/staff/pipeline-next/PipelineChips";
import { PipelineSearch } from "@/components/staff/pipeline-next/PipelineSearch";
import { StageTickList } from "@/components/staff/pipeline-next/StageTickList";
import { pipelineFilterMenus, pipelineStageView, stageTickRows, stageViewWord } from "@/components/staff/pipeline-next/pipeline-stage-view";
import type { PipelineLead, PipelineStage } from "@/components/staff/pipeline-next/types";
import { useStageTicks } from "@/components/staff/pipeline-next/useStageTicks";
import type { PlatformSalesOwnerOption } from "@/lib/platform-sales-contract";
import { b2bCooperation, type B2bFunnelColumn, type B2bLeadPartners } from "@/lib/v3/b2b";
import { pipelineHref, type PipelineQuery } from "@/lib/v3/pipeline-query";
import { closureWords } from "@/lib/v3/wording";

const CLOSED_VIEW_PATH = "/pipeline?view=closed";
const EMPTY_QUERY = { q: null, due: "all", assignment: "all", owner: null } as const;

type Unsorted = ComponentProps<typeof PipelineBoardNext>["unsorted"];

/**
 * «Воронка продаж» нового вида целиком. Над столбцами одна строка, как в amoCRM (25.12.2026): название с числом лидов на экране, поиск с
 * фильтрами под ним (28.12.2026), «Закрытые», «Рассылка» (только у администратора) и «Добавить лида»; ниже — чипы выбранного, ход рассылки
 * и столбцы. Сервер отбирает поиском, сроком и ответственным и читает все этапы разом; отмеченные этапы доска отбирает здесь, без запроса.
 * Показывается через `PipelineNextLazy`.
 */
export function PipelineNextPage({ query, truncated, stages, leads, unsorted, hasUnsorted, ownerOptions, viewerId = null, today, actions, form, notes, canMove, canBroadcast = false, partners = null, leadPartners = {} }: Readonly<{
  query: PipelineQuery;
  /** Прочитаны не все лиды: чисел нет, частичное не выдаётся за общее. */
  truncated: boolean;
  stages: readonly PipelineStage[];
  leads: readonly PipelineLead[];
  unsorted: Exclude<Unsorted, undefined>;
  /** «Неразобранное» положено роли — даже когда фильтры его сейчас убрали. */
  hasUnsorted: boolean;
  ownerOptions: readonly PlatformSalesOwnerOption[];
  /** Сам сотрудник — в фильтре «Ответственный» он только «Мои». */
  viewerId?: string | null;
  today: string;
  actions?: ReactNode;
  form?: ReactNode;
  notes?: ReactNode;
  /** Можно ли менять этапы на доске: право и не просмотр чужими глазами. */
  canMove: boolean;
  /** «Рассылка» из воронки: только настоящий администратор и не в просмотре роли. */
  canBroadcast?: boolean;
  /** Партнёры «Сотрудничества»: не лиды — в числах, отборе этапов и рассылке их нет. */
  partners?: B2bFunnelColumn;
  /** Лиды, которые уже партнёры: одна карточка, карточка лида. */
  leadPartners?: B2bLeadPartners;
}>) {
  const ticks = useStageTicks(hasUnsorted);
  const cooperation = b2bCooperation(partners, leadPartners, leads);
  const data = { stages, leads: cooperation.leads, unsorted, query, truncated };
  const chosen = pipelineStageView(data, ticks.view);
  // Галочка отвечает сразу, а сотни карточек доски перерисовываются следом, не задерживая следующее нажатие.
  const board = pipelineStageView(data, useDeferredValue(ticks.view));
  const rows = stageTickRows(data, ticks.view, hasUnsorted);
  const menus = pipelineFilterMenus({ query, stage: ticks.param, dated: chosen.dated, truncated, owners: ownerOptions, viewerId });
  const resetHref = pipelineHref({ ...query, ...EMPTY_QUERY }, null);
  const stageWord = stageViewWord(rows, ticks.view);
  // Найденные партнёры при неотмеченном «Сотрудничестве»: пустой поиск не должен говорить, что никого нет.
  const hiddenPartners = Array.isArray(cooperation.column) && !board.stages.some((stage) => stage.key === "partnership") ? cooperation.column.length : 0;
  const toolbar = (
    <div className="flex min-w-0 items-center gap-2 @2xl:gap-3">
      <PipelineSearch query={query} stage={ticks.param} menus={menus} marked={stageWord !== null || chosenMenus(menus).length > 0} resetHref={resetHref}>
        <StageTickList rows={rows} onToggle={ticks.toggle} onToggleAll={ticks.toggleAll} />
      </PipelineSearch>
      {/* Закрытые лиды списком, с «Вернуть в работу» (246). */}
      <Link href={CLOSED_VIEW_PATH} prefetch={false} data-testid="v3-pipeline-closed-link"
        className="inline-flex min-h-11 shrink-0 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg @2xl:ms-auto">
        {closureWords.lead.closedList}
      </Link>
    </div>
  );
  return (
    <BroadcastProvider enabled={canBroadcast} stages={stages}>
      <PageShell title="Воронка продаж" count={chosen.count} testId="v3-pipeline" width="full" toolbar={toolbar}
        actions={canBroadcast ? <><BroadcastButton />{actions}</> : actions}>
        {form}
        <PipelineChips query={query} stage={ticks.param} stageWord={stageWord} menus={menus} resetHref={resetHref} />
        {notes}
        {board.closedNarrowed ? <ClosedNarrowedNote /> : null}
        <BroadcastStrip />
        {board.stages.length === 0 && !board.unsorted && !board.closed ? (board.nothingTicked || !board.closedNarrowed ? <PipelineNoColumns nothingTicked={board.nothingTicked} query={query} /> : null)
        : <LeadPartnersContext value={leadPartners}><PipelineBoardNext stages={board.stages} leads={board.leads} unsorted={board.unsorted} filteredStage={board.focus} ownerOptions={ownerOptions}
            hiddenElsewhere={board.hiddenUnsorted + hiddenPartners} partners={cooperation.column} handedExpanded={query.handed === "all"} showOwner={query.assignment !== "mine"} today={today} canMove={canMove}
            trailing={board.closed ? <ClosedLeadsColumn today={today} /> : undefined} /></LeadPartnersContext>}
        <BroadcastBar />
        <BroadcastPanel />
      </PageShell>
    </BroadcastProvider>
  );
}

/** «Закрытые лиды» нового вида: рамка с возвратом к доске, список приходит готовым (прежний `ClosedLeadsList`). */
export function PipelineClosedNextPage({ title, count, backLabel, children }: Readonly<{
  title: string;
  count: number | null;
  backLabel: string;
  children: ReactNode;
}>) {
  return (
    <PageShell title={title} count={count} testId="v3-pipeline-closed"
      back={
        <Link href="/pipeline" className="mb-2 inline-flex min-h-11 items-center gap-1.5 t-label text-fg-2 hover:text-fg hover:underline hover:underline-offset-4">
          <Icon name="arrow-left" size={16} />
          {backLabel}
        </Link>
      }>
      {children}
    </PageShell>
  );
}

/**
 * Просмотр роли: проекция передач отказывает ему, а без неё переданные лиды легли бы в рабочие колонки. Доски нет,
 * как у «Динамики» и «Сегодня»; «Закрытые лиды» читаются и в просмотре (только чтение).
 */
export function PipelinePreviewNextPage({ closedHref, closedLabel }: Readonly<{ closedHref: string; closedLabel: string }>) {
  return (
    <PageShell title="Воронка продаж" testId="v3-pipeline">
      <p className="py-4 t-body-compact text-fg-2" data-testid="v3-pipeline-preview">При просмотре роли воронка не показывается.</p>
      <Link href={closedHref} prefetch={false} data-testid="v3-pipeline-closed-link"
        className="inline-flex min-h-11 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg">
        {closedLabel}
      </Link>
    </PageShell>
  );
}
