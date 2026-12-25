import { dueWordOf, type DueWordView } from "@/components/staff/queue/due-bucket";
import { dayDelta } from "@/components/staff/calendar/types";
import { PLATFORM_ORGANIZATION_TIMEZONE } from "@/lib/platform-organization-time";
import { dayInOrganizationTimezone } from "@/lib/platform-task-deadline";
import { isSalesStageShown } from "@/lib/v3/sales-stage";
import { leadDisplayName } from "@/lib/v3/wording";
import type { LinkFilterMenu } from "@/components/staff/list-next/link-filters-model";
import type { PipelineLead, PipelineStage, PipelineStageKey } from "@/components/staff/pipeline-next/types";

/**
 * Чистые помощники «Воронки продаж» нового вида (без JSX — их проверяют тесты напрямую). Правила те же, что у прежней доски
 * (`Pipeline.tsx`): имя лида из звонка, срок словом от дня чтения страницы, срез «Переданы».
 */

/** Терминальная колонка копится вечно: свёрнутой она показывает только последние карточки (строки приходят новыми вперёд). */
export const HANDED_VISIBLE_LIMIT = 20;

/**
 * Рабочая колонка «Всех этапов» (26.11.2026: в «Новом» 559 карточек одной лентой): сначала первые 20, «Показать ещё» прибавляет по 20.
 * Остаток в пару карточек показывается сразу — кнопка «ещё 1» хуже самой карточки. Открытый лид виден всегда.
 */
export const COLUMN_STEP = 20;
const COLUMN_SLACK = 2;
export function columnLimit(inStage: readonly PipelineLead[], shown: number | undefined, selectedId: string | null): number {
  const base = Math.max(COLUMN_STEP, shown ?? 0);
  const selected = selectedId === null ? -1 : inStage.findIndex((lead) => lead.id === selectedId);
  const limit = Math.max(base, selected + 1);
  return inStage.length - limit <= COLUMN_SLACK ? inStage.length : limit;
}

export const leadLabel = (lead: Pick<PipelineLead, "source" | "name" | "phone">): string => leadDisplayName(lead.source, lead.name, lead.phone);

/** Срок лида словом от полудня сегодняшнего дня Бишкека, который прочитала страница; без срока — null. */
export function leadDueWord(lead: PipelineLead, today: string): DueWordView | null {
  const dueDate = lead.nextActionAt ? lead.workflow.nextActionDueDate : null;
  if (!dueDate) return null;
  return dueWordOf({ dueOn: dueDate, dueAt: null }, new Date(`${today}T06:00:00.000Z`));
}

const CLOCK = new Intl.DateTimeFormat("ru-RU", { timeZone: PLATFORM_ORGANIZATION_TIMEZONE, hour: "2-digit", minute: "2-digit" });

/** Когда лид создан, как на карточке amoCRM: «Сегодня 18:19», «Вчера 15:41», раньше — «23.12.2026». День — по Бишкеку. */
export function leadCreatedWord(createdAt: string, today: string): string {
  const moment = new Date(createdAt);
  const day = dayInOrganizationTimezone(moment);
  const ago = dayDelta(day, today);
  if (ago === 0 || ago === 1) return `${ago === 0 ? "Сегодня" : "Вчера"} ${CLOCK.format(moment)}`;
  return day.split("-").reverse().join(".");
}

/** Этапы доски: прежний этап («Связались») есть, только пока в нём стоят лиды или выбран он сам. */
export function shownStages(stages: readonly PipelineStage[], leads: readonly PipelineLead[], focus: PipelineStageKey | "all"): readonly PipelineStage[] {
  return stages.filter((stage) => isSalesStageShown(stage.key, stage.key === focus || leads.some((lead) => lead.stageKey === stage.key)));
}

/**
 * «Этап» в панели «Фильтры», как «Активные статусы» в фильтре amoCRM (25.12.2026): вкладок этапов над столбцами нет. Рабочие этапы по
 * порядку, последними «Переданы» (вход к переданным лидам); у каждого число лидов и адрес `?stage=`.
 */
export function stageFilterMenu(
  stages: readonly PipelineStage[],
  leads: readonly PipelineLead[],
  focus: PipelineStageKey | "all",
  /** Прочитаны не все лиды: чисел нет, частичное не выдаётся за общее. */
  truncated: boolean,
  hrefOf: (stage: PipelineStageKey | "all") => string,
): LinkFilterMenu {
  const countOf = (counted: (lead: PipelineLead) => boolean) => (truncated ? null : leads.filter(counted).length);
  return {
    key: "stage", label: "Этап", valueLabel: null,
    options: [
      { key: "all", label: "Все этапы", href: hrefOf("all"), selected: focus === "all", count: countOf((lead) => lead.stageKey !== "handed_off") },
      ...shownStages(stages, leads, focus).map((stage) => ({
        key: stage.key, label: stage.title, href: hrefOf(stage.key), selected: stage.key === focus,
        count: countOf((lead) => lead.stageKey === stage.key),
      })),
    ],
  };
}

/** Этапы, которые предлагает форма решения: рабочие, а прежний — только лиду, который на нём стоит. */
export function decisionStages(stages: readonly PipelineStage[], current: PipelineStageKey | null) {
  return stages.flatMap((stage) => stage.key === "handed_off" || !isSalesStageShown(stage.key, stage.key === current) ? [] : [{ key: stage.key, title: stage.title }]);
}

export type StageColumn = Readonly<{ stage: PipelineStage; inStage: readonly PipelineLead[]; visible: readonly PipelineLead[] }>;

/**
 * Колонки доски. «Все этапы» — рабочие этапы рядом; «Переданы» (терминальный исход) не колонка, их открывают в «Фильтрах». Фокус на
 * этапе — одна колонка. Переданные: последние `HANDED_VISIBLE_LIMIT`, пока не раскрыты (`handed=all`).
 */
export function boardColumns(
  stages: readonly PipelineStage[],
  leads: readonly PipelineLead[],
  focus: PipelineStageKey | "all",
  handedExpanded: boolean,
  shown: Readonly<Partial<Record<string, number>>> = {},
  selectedId: string | null = null,
): readonly StageColumn[] {
  return stages
    .filter((stage) => (focus === "all" ? !stage.terminal : stage.key === focus))
    .map((stage) => {
      const inStage = leads.filter((lead) => lead.stageKey === stage.key);
      const visible = stage.terminal
        ? (handedExpanded ? inStage : inStage.slice(0, HANDED_VISIBLE_LIMIT))
        : focus === "all" ? inStage.slice(0, columnLimit(inStage, shown[stage.key], selectedId)) : inStage;
      return { stage, inStage, visible };
    });
}

/** Адрес доски с изменёнными параметрами; прочие параметры сохраняются. */
export function boardHrefOf(pathname: string, search: string, patch: Readonly<Record<string, string | null>>): string {
  const params = new URLSearchParams(search);
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) params.delete(key);
    else params.set(key, value);
  }
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}
