/**
 * Шаги «Воронки поступления» по доскам (уровень 1, решение владельца 03.12.2026): по одному файлу на доску в
 * `src/content/pipelines/admissions/*.json`. Доска — направление поступления; у «Европы» своя доска у каждой страны
 * (Италия, Чехия, Польша — решение владельца 05.12.2026: «Италия отдельно, Чехия и Польша тоже отдельно, убираешь
 * Europe»; Австрия и Германия — 17.12.2026, шаги прежней общей доски «Европа»), а куратор и права по-прежнему по направлению EUROPE (как «Путь поступления» в `src/content/timelines/`).
 * Подпись, порядок и вкладку шага меняют в одном файле и выпускают релиз. Схема файлов: `SCHEMA.md` рядом с ними.
 *
 * Этот модуль — единственный шов: доска, «Студенты», шапка дела, «Добавить студента» и действие перемещения берут
 * шаги и подписи только отсюда. Переход на уровень 2 (шаги в базе) меняет только то, откуда модуль читает.
 *
 * Девять ключей шага (`ADMISSIONS_PIPELINE_STAGES`) — правило базы (`CHECK` миграции 187, списки
 * `move_case_pipeline_v2`); файл направления выбирает из них свои шаги, но новых не придумывает. База по-прежнему
 * принимает все девять для любого дела, поэтому дело в шаге, которого нет на доске его направления, показывается в
 * ближайшей колонке (`columnFor`) и никогда не пропадает.
 *
 * Файлы проверяются при импорте тем же строгим разбором, что и «Путь поступления» (`strict-content.ts`): неверный
 * файл ломает сборку и тесты. Модуль клиент-безопасный: без server-only и Supabase.
 */
import cn from "../content/pipelines/admissions/cn.json" with { type: "json" };
import my from "../content/pipelines/admissions/my.json" with { type: "json" };
import it from "../content/pipelines/admissions/it.json" with { type: "json" };
import cz from "../content/pipelines/admissions/cz.json" with { type: "json" };
import pl from "../content/pipelines/admissions/pl.json" with { type: "json" };
import at from "../content/pipelines/admissions/at.json" with { type: "json" };
import de from "../content/pipelines/admissions/de.json" with { type: "json" };
import ae from "../content/pipelines/admissions/ae.json" with { type: "json" };
import tr from "../content/pipelines/admissions/tr.json" with { type: "json" };
import fallback from "../content/pipelines/admissions/default.json" with { type: "json" };
import {
  ADMISSIONS_PIPELINE_STAGES,
  type AdmissionsPipelineStage,
  type AdmissionsPipelineTab,
} from "./platform-admissions-pipeline-contract.ts";
import { strictOneOf, strictRecord, type StrictContentCtx } from "./strict-content.ts";
import { STUDY_COUNTRY_CODES, studyCountryDirection, studyCountryFromText } from "./study-countries.ts";

/** Направление сотрудников, чьи страны идут каждая своей доской. */
const PER_COUNTRY_DIRECTION = "EUROPE";

/** Доска страны из `study-countries.json`: направление страны, а у «Европы» — сама страна. */
function boardOfCountry(code: string): string | null {
  const direction = studyCountryDirection(code);
  return direction === PER_COUNTRY_DIRECTION ? code : direction;
}

/**
 * Доски «Воронки поступления» по порядку стран: CN, MY, AE, TR, IT, CZ, PL, AT, DE. Имя исторически — «направления»: значение
 * передают экраны как `direction` (`admissionsPipelineDirectionOfCountry`).
 */
export const ADMISSIONS_PIPELINE_DIRECTIONS: readonly string[] = Object.freeze([
  ...new Set(STUDY_COUNTRY_CODES.map(boardOfCountry).filter((board): board is string => board !== null)),
]);
export type AdmissionsPipelineDirection = string;

/** Фазы шагов по порядку: сперва «Поступление», потом «Виза и выезд» (поле `tab` файла; вкладок доски с 15.12.2026 нет). */
export const ADMISSIONS_PIPELINE_TABS = ["admission", "visa"] as const satisfies readonly AdmissionsPipelineTab[];

export type AdmissionsPipelineStep = Readonly<{
  key: AdmissionsPipelineStage;
  label: string;
  tab: AdmissionsPipelineTab;
}>;

export type AdmissionsPipelineConfig = Readonly<{
  /** null — общий файл `default.json`: «Все страны» и дела без известного направления. */
  direction: AdmissionsPipelineDirection | null;
  /** Шаг, с которого начинается дело, заведённое из CRM. Всегда есть на доске. */
  entryStage: AdmissionsPipelineStage;
  steps: readonly AdmissionsPipelineStep[];
  /** Подпись последней колонки с делами, завершёнными «Поступил» (27.12.2026 — на каждой доске); null — в файле её нет. */
  completedColumn: string | null;
}>;

/** Ключи файлов: доски строчными и общий файл. */
export const ADMISSIONS_PIPELINE_FILE_KEYS = Object.freeze([
  ...ADMISSIONS_PIPELINE_DIRECTIONS.map((direction) => direction.toLowerCase()),
  "default",
]);

const LABEL_MAX = 40;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

/** Подпись колонки: непустая, без пробелов по краям и двойных пробелов, до 40 знаков, без управляющих. */
function columnLabel(ctx: StrictContentCtx, value: unknown, path: string): string {
  if (typeof value !== "string" || value.length === 0 || value !== value.trim() || /\s{2,}/u.test(value)
    || value.length > LABEL_MAX || CONTROL.test(value)) {
    ctx.fail(path, `empty, untrimmed or longer than ${LABEL_MAX}`);
  }
  return value as string;
}

class AdmissionsPipelineContentError extends Error {
  constructor(file: string, path: string, reason: string) {
    super(`admissions pipeline ${file}: ${path}: ${reason}`);
    this.name = "AdmissionsPipelineContentError";
  }
}

/** Строгий разбор одного файла. Экспортирован для тестов; экраны берут готовые шаги функциями ниже. */
export function parseAdmissionsPipelineFile(value: unknown, key: string): AdmissionsPipelineConfig {
  const ctx: StrictContentCtx = {
    file: key,
    fail: (path, reason) => {
      throw new AdmissionsPipelineContentError(key, path, reason);
    },
  };
  if (!ADMISSIONS_PIPELINE_FILE_KEYS.includes(key)) ctx.fail("$", "unknown file key");
  const general = key === "default";
  const root = strictRecord(ctx, value, "$", ["schemaVersion", "direction", "entryStage", "steps"], ["completedColumn"]);
  if (root.schemaVersion !== 1) ctx.fail("$.schemaVersion", "not 1");
  const direction = general ? "default" : key.toUpperCase();
  if (root.direction !== direction) ctx.fail("$.direction", `not ${direction}`);
  if (!Array.isArray(root.steps) || root.steps.length === 0) ctx.fail("$.steps", "not a non-empty array");

  const seenKeys = new Set<string>();
  const seenLabels = new Set<string>();
  let lastOrder = -1;
  let lastTab: AdmissionsPipelineTab = "admission";
  const steps = (root.steps as unknown[]).map((raw, index): AdmissionsPipelineStep => {
    const path = `$.steps[${index}]`;
    const step = strictRecord(ctx, raw, path, ["key", "label", "tab"]);
    const stage = strictOneOf(ctx, step.key, `${path}.key`, ADMISSIONS_PIPELINE_STAGES);
    if (seenKeys.has(stage)) ctx.fail(`${path}.key`, "duplicate step");
    seenKeys.add(stage);
    const order = ADMISSIONS_PIPELINE_STAGES.indexOf(stage);
    if (order < lastOrder) ctx.fail(`${path}.key`, "out of the order of the known steps");
    lastOrder = order;
    const label = columnLabel(ctx, step.label, `${path}.label`);
    if (seenLabels.has(label)) ctx.fail(`${path}.label`, "duplicate label");
    seenLabels.add(label);
    const tab = strictOneOf(ctx, step.tab, `${path}.tab`, ADMISSIONS_PIPELINE_TABS);
    if (tab === "admission" && lastTab === "visa") ctx.fail(`${path}.tab`, "admission step after a visa step");
    lastTab = tab;
    return Object.freeze({ key: stage, label, tab });
  });
  for (const tab of ADMISSIONS_PIPELINE_TABS) {
    if (!steps.some((step) => step.tab === tab)) ctx.fail("$.steps", `no step on tab ${tab}`);
  }
  // Общий файл — это доска «Все страны»: на ней карточка любого направления стоит в своём шаге, поэтому все известные шаги.
  if (general && steps.length !== ADMISSIONS_PIPELINE_STAGES.length) ctx.fail("$.steps", "default needs all known steps");
  const entry = strictOneOf(ctx, root.entryStage, "$.entryStage", ADMISSIONS_PIPELINE_STAGES);
  if (!seenKeys.has(entry)) ctx.fail("$.entryStage", "not a step of this board");
  const completedColumn = root.completedColumn === undefined ? null : columnLabel(ctx, root.completedColumn, "$.completedColumn");
  if (completedColumn !== null && seenLabels.has(completedColumn)) ctx.fail("$.completedColumn", "repeats a step label");
  return Object.freeze({
    direction: general ? null : (direction as AdmissionsPipelineDirection),
    entryStage: entry,
    steps: Object.freeze(steps),
    completedColumn,
  });
}

const DEFAULT_CONFIG = parseAdmissionsPipelineFile(fallback, "default");
// Набор файлов — ровно направления из `study-countries.json` и общий файл: новое направление без файла (или файл
// без направления) ломает сборку.
const FILES: Readonly<Record<string, unknown>> = Object.freeze({ cn, my, ae, tr, it, cz, pl, at, de });
if (Object.keys(FILES).sort().join(",") !== ADMISSIONS_PIPELINE_DIRECTIONS.map((code) => code.toLowerCase()).sort().join(",")) {
  throw new Error("admissions pipeline: the files differ from the boards of study-countries.json");
}
const CONFIGS = Object.freeze(Object.fromEntries(ADMISSIONS_PIPELINE_DIRECTIONS.map((direction) =>
  [direction, parseAdmissionsPipelineFile(FILES[direction.toLowerCase()], direction.toLowerCase())]))) as Readonly<Record<AdmissionsPipelineDirection, AdmissionsPipelineConfig>>;

export function isAdmissionsPipelineDirection(value: unknown): value is AdmissionsPipelineDirection {
  return typeof value === "string" && (ADMISSIONS_PIPELINE_DIRECTIONS as readonly string[]).includes(value);
}

function isStage(value: unknown): value is AdmissionsPipelineStage {
  return typeof value === "string" && (ADMISSIONS_PIPELINE_STAGES as readonly string[]).includes(value);
}

/** Файл направления; null, неизвестное значение — общий файл (доска «Все страны»). */
export function admissionsPipelineConfig(direction?: string | null): AdmissionsPipelineConfig {
  return isAdmissionsPipelineDirection(direction) ? CONFIGS[direction] : DEFAULT_CONFIG;
}

/** Шаги доски направления по порядку колонок. */
export function pipelineStepsFor(direction?: string | null): readonly AdmissionsPipelineStep[] {
  return admissionsPipelineConfig(direction).steps;
}

/** Входной шаг направления: с него начинается дело, заведённое из CRM. */
export function entryStage(direction?: string | null): AdmissionsPipelineStage {
  return admissionsPipelineConfig(direction).entryStage;
}

/** Подпись колонки «завершённые «Поступил»» доски направления, «Европы» и «Все страны» (общий файл); null — колонки нет. */
export function completedColumnLabel(direction?: string | null): string | null {
  return admissionsPipelineConfig(direction).completedColumn;
}

/** Есть ли шаг на доске направления. Действие перемещения отказывает в шаге, которого нет. */
export function isStageOnBoard(stage: string | null | undefined, direction?: string | null): stage is AdmissionsPipelineStage {
  return isStage(stage) && pipelineStepsFor(direction).some((step) => step.key === stage);
}

/**
 * Колонка, в которой показывается дело: его шаг, если он есть на доске, иначе ближайший шаг доски в порядке девяти
 * шагов; при равном расстоянии — более ранний (карточка не забегает вперёд). Китай: `new` и `shortlist` —
 * «Сбор документов», `scholarship` — «Приглашение».
 */
export function columnFor(stage: AdmissionsPipelineStage, direction?: string | null): AdmissionsPipelineStage {
  return columnForSteps(pipelineStepsFor(direction), stage);
}

/** Правило ближайшей колонки над готовым списком шагов (экспортировано для тестов). */
export function columnForSteps(steps: readonly AdmissionsPipelineStep[], stage: AdmissionsPipelineStage): AdmissionsPipelineStage {
  if (steps.some((step) => step.key === stage)) return stage;
  const at = ADMISSIONS_PIPELINE_STAGES.indexOf(stage);
  let best = steps[0]!;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const step of steps) {
    const distance = Math.abs(ADMISSIONS_PIPELINE_STAGES.indexOf(step.key) - at);
    if (distance < bestDistance) {
      best = step;
      bestDistance = distance;
    }
  }
  return best.key;
}

/**
 * Колонка дела на доске `board`: сначала шаг, который показывает само дело (доска его страны), затем колонка этой доски.
 * Без первого шага итальянское дело в `new` на «Все страны» стояло в «Новые», а в самом деле был «Сбор документов» (№8).
 */
export function caseColumn(
  row: Readonly<{ pipelineStage: AdmissionsPipelineStage; targetCountry: string | null }>,
  board?: string | null,
): AdmissionsPipelineStage {
  return columnFor(columnFor(row.pipelineStage, admissionsPipelineDirectionOfCountry(row.targetCountry)), board);
}

/**
 * Перенос, который ничего не пишет: тот же шаг, а бросок карточки — ещё и в колонку, где она уже стоит (случайный бросок
 * не должен писать в базу). Явный выбор этой колонки в меню дело переводит.
 */
export function moveWritesNothing(
  row: Readonly<{ pipelineStage: AdmissionsPipelineStage; targetCountry: string | null }>,
  stage: AdmissionsPipelineStage,
  via: "menu" | "drag",
  board?: string | null,
): boolean {
  return stage === row.pipelineStage || (via === "drag" && stage === caseColumn(row, board));
}

function stepOf(stage: AdmissionsPipelineStage, direction?: string | null): AdmissionsPipelineStep {
  const column = columnFor(stage, direction);
  return pipelineStepsFor(direction).find((step) => step.key === column)!;
}

/**
 * Подпись шага дела на доске его направления (подпись колонки, где стоит карточка). null — ключ не из девяти:
 * сырой ключ на экран не попадает.
 */
export function stageLabel(stage: string | null | undefined, direction?: string | null): string | null {
  return isStage(stage) ? stepOf(stage, direction).label : null;
}

/**
 * Фаза шага дела на доске его направления: «Поступление» или «Виза и выезд» (поле `tab` файла). С 15.12.2026 доска одна,
 * без вкладок (решение владельца); фаза осталась только цветом чипа и дорожки этапа.
 */
export function stageTabFor(stage: AdmissionsPipelineStage, direction?: string | null): AdmissionsPipelineTab {
  return stepOf(stage, direction).tab;
}

/**
 * Все слова шага там, где страна не одна («Все страны», раздел «Европа», фильтр «Этап» без страны): у стран шаг называется
 * по-разному, и это слова всех стран по порядку досок. Доска одной страны — одно слово её файла. Этапы самих дел и их
 * слова не меняются. `board` — доска страны, раздел «EUROPE» или ничего («Все страны»). null — ключ не из девяти.
 */
export function boardStageNames(stage: string | null | undefined, board?: string | null): readonly string[] | null {
  if (!isStage(stage)) return null;
  // Читается до проверки доски: тип направления — строка, и после неё `board` для компилятора уже не строка.
  const europe = board === PER_COUNTRY_DIRECTION;
  if (isAdmissionsPipelineDirection(board)) return [stageLabel(stage, board)!];
  const boards = europe
    ? ADMISSIONS_PIPELINE_DIRECTIONS.filter((code) => studyCountryDirection(code) === PER_COUNTRY_DIRECTION)
    : ADMISSIONS_PIPELINE_DIRECTIONS;
  // Общий файл (`null`) — последним: так называется дело без известной страны, и там есть все шаги.
  const words = [...boards, null].flatMap((code) => pipelineStepsFor(code).filter((step) => step.key === stage).map((step) => step.label));
  return [...new Set(words)];
}

/**
 * Слово колонки доски, пункта меню и сообщений: одно или два слова стран — «Подача / Готовы к подаче»; с трёх заголовок
 * колонки вышел бы в четыре строки, поэтому общее слово общего файла, а все слова — в подсказке заголовка
 * (`boardStageHint`).
 */
export function boardStageLabel(stage: string | null | undefined, board?: string | null): string | null {
  const names = boardStageNames(stage, board);
  if (names === null) return null;
  return names.length < 3 ? names.join(" / ") : pipelineStepsFor(null).find((step) => step.key === stage)!.label;
}

/** Подсказка заголовка колонки: все слова стран, когда в заголовке общее слово; иначе null — подсказывать нечего. */
export function boardStageHint(stage: string | null | undefined, board?: string | null): string | null {
  const names = boardStageNames(stage, board);
  return names !== null && names.length > 2 ? names.join(" / ") : null;
}

/**
 * Куда меню «⋯ → Переместить в…» карточки предлагает перенести дело: все шаги доски (страна фильтра) по порядку, кроме
 * шага самого дела и шагов, которых нет на доске страны дела (их перемещение отказывает). Дело в шаге, которого на доске
 * нет (Китай: `new`), стоит в ближайшей колонке — её шаг предлагается: так дело переводят в шаг своей доски.
 * Слова пунктов — слова колонок этой доски (`boardStageLabel`).
 */
export function admissionsMoveTargets(
  boardDirection: string | null | undefined,
  row: Readonly<{ pipelineStage: AdmissionsPipelineStage; targetCountry: string | null }>,
): readonly AdmissionsPipelineStep[] {
  const caseDirection = admissionsPipelineDirectionOfCountry(row.targetCountry);
  return pipelineStepsFor(boardDirection)
    .filter((step) => step.key !== row.pipelineStage && isStageOnBoard(step.key, caseDirection))
    .map((step) => ({ ...step, label: boardStageLabel(step.key, boardDirection)! }));
}

/**
 * Доска дела по стране дела (`target_country`, свободный текст: `CN`, «Китай», «China»): CN, MY, AE, TR — доска
 * направления (поле `direction` в `study-countries.json`), страны Европы — каждая своя (05.12.2026, Австрия и Германия — 17.12.2026). Страна
 * вне списка или пустая — null (общий файл). То же правило, что у фильтра «Страна» доски (`study_country_from_text`,
 * миграции 284 и 375).
 */
export function admissionsPipelineDirectionOfCountry(country: string | null | undefined): AdmissionsPipelineDirection | null {
  const code = studyCountryFromText(country);
  return code === null ? null : boardOfCountry(code);
}

/**
 * Этап, который телефон (одна колонка доски) показывает при открытии (Э8.11): этап из адреса (`?stage=`), если он есть на
 * доске направления, — обновление страницы его сохраняет; иначе первый этап с делами (дело стоит в своей колонке,
 * `caseColumn`); все этапы пусты — первый. С 15.12.2026 все шаги доски в одном ряду, без вкладок.
 */
export function admissionsNarrowStage(
  direction: string | null | undefined,
  rows: readonly Readonly<{ pipelineStage: AdmissionsPipelineStage; targetCountry: string | null }>[],
  requested: string | null | undefined,
): AdmissionsPipelineStage {
  const stages = pipelineStepsFor(direction).map((step) => step.key);
  return stages.find((stage) => stage === requested)
    ?? stages.find((stage) => rows.some((row) => caseColumn(row, direction) === stage))
    ?? stages[0]!;
}
