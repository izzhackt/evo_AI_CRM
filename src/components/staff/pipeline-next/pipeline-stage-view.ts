import type { LinkFilterMenu } from "@/components/staff/list-next/link-filters-model";
import type { PipelineLead, PipelineStage, PipelineStageKey } from "@/components/staff/pipeline-next/types";
import { countedLeads, isSalesUnsorted, SALES_UNSORTED_TITLE } from "@/lib/sales-pipeline-steps";
import type { PlatformSalesOwnerOption } from "@/lib/platform-sales-contract";
import { pipelineHref, pipelineNarrowed, type PipelineQuery } from "@/lib/v3/pipeline-query";
import { stageViewParam, WORKING_TICKS, type StageTick, type StageView } from "@/lib/v3/pipeline-stage-ticks";
import type { SalesUnsorted } from "@/lib/v3/sales-unsorted";

/** Закрытые без продажи: последняя строка «Этапа» и последняя колонка доски (28.12.2026, «Проваленные» — слово владельца). */
export const CLOSED_STAGE_TITLE = "Проваленные";

type BoardData<Unsorted extends SalesUnsorted> = Readonly<{
  stages: readonly PipelineStage[];
  leads: readonly PipelineLead[];
  /** «Неразобранное» под нынешними фильтрами; `null` — роли не положено или фильтры его убрали. */
  unsorted: Unsorted | null;
  query: PipelineQuery;
  truncated: boolean;
}>;

/**
 * Что из прочитанного стоит на доске при этом выборе этапов. Чтение одно на все этапы, поэтому галочка отбирает на месте. Неразобранные —
 * свой этап: администратор видит их и среди лидов, и там они не считаются второй раз, даже когда «Неразобранное» не отмечено.
 */
export function pipelineStageView<Unsorted extends SalesUnsorted>({ stages, leads, unsorted, query, truncated }: BoardData<Unsorted>, view: StageView) {
  const waiting = new Set(unsorted?.rows.map((row) => row.leadId));
  const own = waiting.size > 0 ? leads.filter((lead) => !waiting.has(lead.id)) : leads;
  const ticked = new Set<string>(view.handed ? ["handed_off"] : view.ticks);
  const shownStages = stages.filter((stage) => ticked.has(stage.key));
  const shownUnsorted = ticked.has("unsorted") ? unsorted : null;
  const onScreen = own.filter((lead) => ticked.has(lead.stageKey));
  // База отдаёт не больше 200 неразобранных строк, а `total` считает все. Остальных администратор видит и среди лидов, на «Лид
  // распределён», поэтому в числе шапки каждый входит один раз. Кто не видит лидов без ответственного, у того вычитать нечего.
  const unlisted = shownUnsorted ? shownUnsorted.total - countedLeads(shownUnsorted.rows) : 0;
  const twice = unlisted > 0 ? Math.min(unlisted, countedLeads(onScreen.filter((lead) => isSalesUnsorted(lead.stageKey, lead.workflow.currentOwnerMembershipId)))) : 0;
  // Со сроком «Неразобранного» на доске нет, и его лиды возвращаются в свой этап: число у «Срока» — то, что откроется по нажатию.
  const dated = leads.filter((lead) => ticked.has(lead.stageKey));
  const closed = ticked.has("closed");
  // Отмечен один этап воронки — он открыт списком во всю ширину, как по прежней ссылке `?stage=`.
  const focus: PipelineStageKey | "all" = ticked.size === 1 && shownStages.length === 1 ? shownStages[0]!.key : "all";
  return {
    leads: own, dated, focus, stages: shownStages, unsorted: shownUnsorted,
    /** Поиск, срок и ответственный среди закрытых не ищут: колонки нет, вместо неё строка об этом. */
    closed: closed && !pipelineNarrowed(query),
    closedNarrowed: closed && pipelineNarrowed(query),
    /** Лидов в работе на экране, без тестовых. Прочитаны не все или отмечены одни «Проваленные» (их читают страницами) — числа нет. */
    count: truncated || (closed && ticked.size === 1) ? null : countedLeads(onScreen) + (shownUnsorted?.total ?? 0) - twice,
    /** Найдены в «Неразобранном», а этап не отмечен: пустой поиск не говорит, что лидов нет. */
    hiddenUnsorted: shownUnsorted ? 0 : unsorted?.rows.length ?? 0,
    nothingTicked: ticked.size === 0,
  };
}

export type StageTickRow = Readonly<{ key: StageTick; title: string; checked: boolean; count: number | null }>;

/** Строки «Этапа»: «Неразобранное» (если положено роли), шаги воронки, «Проваленные». «Переданных» здесь нет (владелец 28.12.2026). */
export function stageTickRows<Unsorted extends SalesUnsorted>(data: BoardData<Unsorted>, view: StageView, hasUnsorted: boolean): readonly StageTickRow[] {
  const { leads } = pipelineStageView(data, view);
  const titles = new Map<string, string>([["unsorted", SALES_UNSORTED_TITLE], ...data.stages.map((stage): [string, string] => [stage.key, stage.title])]);
  const countOf = (key: StageTick) => (data.truncated ? null : key === "unsorted" ? data.unsorted?.total ?? 0 : countedLeads(leads.filter((lead) => lead.stageKey === key)));
  return [
    ...WORKING_TICKS.filter((key) => key !== "unsorted" || hasUnsorted)
      .map((key) => ({ key, title: titles.get(key) ?? key, checked: view.ticks.includes(key), count: countOf(key) })),
    { key: "closed", title: CLOSED_STAGE_TITLE, checked: view.ticks.includes("closed"), count: null },
  ];
}

/** Слово чипа «Этап: …»; `null` — отмечены все рабочие этапы, говорить нечего. */
export function stageViewWord(rows: readonly StageTickRow[], view: StageView): string | null {
  if (view.handed) return "Переданы";
  if (stageViewParam(view) === null) return null;
  const chosen = rows.filter((row) => row.checked);
  if (chosen.length === 0) return "ничего не отмечено";
  if (chosen.length === rows.length) return `рабочие и «${CLOSED_STAGE_TITLE}»`;
  return chosen.length <= 2 ? chosen.map((row) => row.title).join(", ") : `отмечено ${chosen.length} из ${rows.length}`;
}

/**
 * «Ответственный» и «Срок» панели — ссылки: их отбирает сервер. Числа «Срока» считают лидов отмеченных этапов: при «Все» видны все группы, с
 * выбранным сроком известно только его собственное число; чтение обрезано — чисел нет.
 */
export function pipelineFilterMenus({ query, stage, dated, truncated, owners, viewerId = null }: Readonly<{
  query: PipelineQuery;
  stage: string | null;
  dated: readonly PipelineLead[];
  truncated: boolean;
  owners: readonly PlatformSalesOwnerOption[];
  /** Сам сотрудник: в списке его имени нет — это «Мои» (№49). */
  viewerId?: string | null;
}>): readonly LinkFilterMenu[] {
  const others = owners.filter((row) => row.membershipId !== viewerId);
  // Адрес с собственным номером (ссылка) — тоже «Мои».
  const responsible = query.owner === null ? query.assignment : query.owner === viewerId ? "mine" : query.owner;
  const listed = query.owner === null || query.owner === viewerId || others.some((row) => row.membershipId === query.owner);
  const ownerOptions = [
    ...([["all", "Все"], ["mine", "Мои"], ["unassigned", "Без ответственного"]] as const)
      .map(([key, label]) => ({ key: key as string, label, patch: { assignment: key, owner: null } })),
    ...[...(listed ? [] : [{ membershipId: query.owner!, displayLabel: "Выбранный сотрудник" }]), ...others]
      .map((row) => ({ key: row.membershipId, label: row.displayLabel, patch: { assignment: "all" as const, owner: row.membershipId } })),
  ];
  const dueOptions = [["all", "Все", null], ["overdue", "Просрочено", "overdue"], ["today", "Сегодня", "today"], ["unscheduled", "Без действия", "none"]] as const;
  return [
    {
      key: "owner", label: "Ответственный", valueLabel: null,
      options: ownerOptions.map(({ key, label, patch }) => ({ key, label, href: pipelineHref({ ...query, ...patch }, stage), selected: key === responsible })),
    },
    {
      key: "due", label: "Срок", valueLabel: null,
      options: dueOptions.map(([key, label, due]) => ({
        key, label, href: pipelineHref({ ...query, due: key }, stage), selected: key === query.due,
        count: truncated || due === null ? null
          : query.due === "all" ? countedLeads(dated.filter((lead) => lead.due === due))
          : query.due === key ? countedLeads(dated) : null,
      })),
    },
  ];
}
