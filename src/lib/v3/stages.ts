/**
 * Один набор этапов CRM (Э1.4 плана редизайна, умолчания владельца 26.09.2026):
 * порядок, слово и фаза каждого этапа. Слова — из единственного словаря
 * `wording.ts`, здесь их не переводят заново: доска, «Студенты», дело студента,
 * чип и дорожка этапа говорят одно и то же.
 *
 * - Продажи — рабочие этапы и «Переданы» (исход: завершённая передача
 *   в поступление, колонка доски продаж). Слова — из файла
 *   `src/content/pipelines/sales/default.json` (`sales-pipeline-steps.ts`),
 *   порядок — правило базы (`sales-stage.ts`, миграция 459).
 * - Поступление — шаги доски направления дела (`pipeline_stage`, файлы
 *   `src/content/pipelines/admissions/*.json` через `admissions-pipeline-steps.ts`):
 *   слово, порядок и фаза («Поступление» или «Виза и выезд», вкладки доски)
 *   берутся оттуда. Без направления — общий файл, сегодняшние девять шагов.
 *
 * Отдельные слова этапа процесса (`operational_stage`, «индивидуальный …»)
 * экраны сотрудников не показывают: их читает только портал студента.
 */
import { admissionsPipelineDirectionOfCountry, boardStageNames, columnFor, isStageOnBoard, pipelineStepsFor, stageLabel, stageTabFor } from "../admissions-pipeline-steps.ts";
import {
  ADMISSIONS_PIPELINE_STAGES,
  type AdmissionsPipelineStage,
} from "../platform-admissions-pipeline-contract.ts";
import { SALES_BOARD_STAGES, type SalesBoardStage } from "./sales-stage.ts";
import { isSalesUnsorted, salesStage, SALES_UNSORTED_TITLE } from "../sales-pipeline-steps.ts";
import { admissionsPipelineTab } from "./wording.ts";

/** Три фазы — три цвета: только у чипа и дорожки этапа и всегда со словом. */
export type StagePhase = "sales" | "admission" | "visa";

export const STAGE_PHASE_TITLE: Readonly<Record<StagePhase, string>> = Object.freeze({
  sales: "Продажи",
  admission: admissionsPipelineTab("admission"),
  visa: admissionsPipelineTab("visa"),
});

export type SalesTrackStage = SalesBoardStage;
export type StageTrackKind = "sales" | "admissions";
export type TrackStage<Kind extends StageTrackKind> = Kind extends "sales" ? SalesTrackStage : AdmissionsPipelineStage;

/** Этапы доски продаж по порядку колонок: рабочие и «Переданы». */
export const SALES_TRACK_STAGES: readonly SalesTrackStage[] = SALES_BOARD_STAGES;

/** Девять известных ключей этапа поступления (правило базы); шаги доски направления — `pipelineStepsFor`. */
export const ADMISSIONS_TRACK_STAGES: readonly AdmissionsPipelineStage[] = ADMISSIONS_PIPELINE_STAGES;

/** «Лид распределён» … «Сотрудничество», «Переданы» — заголовки колонок доски продаж. */
export function salesStageTitle(key: string | null | undefined): string | null {
  return salesStage(key);
}

/** Чип этапа лида в чате. `unsorted` — лид никому не дали: этап у него не меняют. */
export type SalesStageChip = Readonly<{ label: string; phase: StagePhase | null; unsorted?: boolean }>;

/**
 * Чип этапа в шапке чата и в панели лида. Первый этап без ответственного — «Неразобранное», а не «Лид распределён»;
 * ответственный не прочитан (`undefined`) — чипа нет, потому что ни одно из двух слов тогда не доказано.
 */
export function salesStageChip(stage: string, ownerMembershipId: string | null | undefined): SalesStageChip | null {
  if (stage === "closed") return Object.freeze({ label: "Лид закрыт", phase: null });
  if (stage === "new" && ownerMembershipId === undefined) return null;
  if (isSalesUnsorted(stage, ownerMembershipId)) return Object.freeze({ label: SALES_UNSORTED_TITLE, phase: "sales", unsorted: true });
  const label = salesStage(stage);
  return label ? Object.freeze({ label, phase: stagePhase("sales", stage) }) : null;
}

/** Слово этапа дела — слово колонки «Воронки поступления» на доске направления дела. */
export function admissionsStageTitle(key: string | null | undefined, direction?: string | null): string | null {
  return stageLabel(key, direction);
}

/** То же по строке дела: доска — страны дела (в «Европе» у каждой свои слова), без страны — его направления. */
export function caseStageTitle(row: Readonly<{ pipelineStage: string | null; targetCountry: string | null; admissionsDirection: string | null }>): string | null {
  return admissionsStageTitle(row.pipelineStage, admissionsPipelineDirectionOfCountry(row.targetCountry) ?? row.admissionsDirection);
}

function isAdmissionsStage(key: string): key is AdmissionsPipelineStage {
  return (ADMISSIONS_TRACK_STAGES as readonly string[]).includes(key);
}

function isSalesStage(key: string): key is SalesTrackStage {
  return (SALES_TRACK_STAGES as readonly string[]).includes(key);
}

/** Фаза этапа (у поступления — вкладка его колонки на доске направления); null — ключа нет в наборе. */
export function stagePhase(kind: StageTrackKind, key: string | null | undefined, direction?: string | null): StagePhase | null {
  if (key == null) return null;
  if (kind === "sales") return isSalesStage(key) ? "sales" : null;
  return isAdmissionsStage(key) ? stageTabFor(key, direction) : null;
}

export type StageTrackStep = Readonly<{
  key: string;
  title: string;
  phase: StagePhase;
  state: "done" | "current" | "next";
}>;

export type StageTrackView = Readonly<{
  kind: StageTrackKind;
  steps: readonly StageTrackStep[];
  current: StageTrackStep;
  /** 1-based место текущего этапа в наборе. */
  position: number;
}>;

/**
 * Дорожка этапа: все этапы набора по порядку, пройденные, текущий и
 * следующие. null — этапа нет в наборе: дорожку без текущего этапа не рисуем.
 * Поступление — шаги доски направления дела; дело в шаге, которого на ней
 * нет, стоит на ближайшем шаге (`columnFor`), как его карточка на доске.
 */
export function stageTrack(kind: StageTrackKind, current: string | null | undefined, direction?: string | null): StageTrackView | null {
  const keys: readonly string[] = kind === "sales" ? SALES_TRACK_STAGES : pipelineStepsFor(direction).map((step) => step.key);
  const placed = kind === "admissions" && current != null && isAdmissionsStage(current) ? columnFor(current, direction) : current;
  const index = placed == null ? -1 : keys.indexOf(placed);
  if (index < 0) return null;
  const steps = keys.map((key, at): StageTrackStep => {
    const title = kind === "sales" ? salesStageTitle(key) : admissionsStageTitle(key, direction);
    const phase = stagePhase(kind, key, direction);
    if (title === null || phase === null) throw new Error("Stage set has a stage without a word or a phase.");
    return Object.freeze({ key, title, phase, state: at < index ? "done" : at === index ? "current" : "next" });
  });
  return Object.freeze({ kind, steps: Object.freeze(steps), current: steps[index]!, position: index + 1 });
}

/**
 * Фильтр «Этап» списков дел: шаги доски направления, выбранного в фильтре «Направление» (без него — общий файл,
 * все шаги). Фильтр отбирает дела по самому шагу в базе: дело Китая в `new` под «Сбор документов» не попадает,
 * хотя на доске стоит в этой колонке (уровень 1). Без одной страны — все слова всех стран (`boardStageNames`, №8), а не
 * общее слово колонки: в строке списка этап назван словом страны дела.
 */
export function admissionsStageFilterSteps(direction?: string | null): readonly Readonly<{ key: AdmissionsPipelineStage; label: string }>[] {
  return pipelineStepsFor(direction).map(({ key }) => ({ key, label: boardStageNames(key, direction)!.join(" / ") }));
}

/** Слово выбранного в фильтре шага: со своей доски, а шаг, которого на ней нет (адрес), — общими словами стран. */
export function admissionsStageFilterWord(stage: string | null | undefined, direction?: string | null): string | null {
  return boardStageNames(stage, isStageOnBoard(stage, direction) ? direction : null)?.join(" / ") ?? null;
}
