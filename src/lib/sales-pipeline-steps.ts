/**
 * Шаги «Воронки продаж» из файла (уровень 1, тот же шаблон, что у «Воронки поступления», решение владельца 03.12.2026):
 * `src/content/pipelines/sales/default.json`, схема — `SCHEMA.md` рядом. Подпись шага меняют одной строкой файла и
 * выпускают релиз.
 *
 * Модуль — единственный шов для слов этапов продаж: доска, «Сегодня», Lead 360, «Маркетинг», «Переписки» и память
 * ИИ-агента берут их отсюда. Набор и порядок шагов — правило базы (`CHECK leads_u4_stage_key_check` миграции 086,
 * набор и порядок воронки amoCRM — миграция 459, передача только из `qualified`): файл их не меняет, разбор требует ровно эти
 * ключи по порядку. «Переданы» (`handed_off`) — не `stage_key`, а колонка завершённой передачи (`sales-stage.ts`).
 *
 * Файл проверяется при импорте тем же строгим разбором, что и «Путь поступления» (`strict-content.ts`): неверный файл
 * ломает сборку и тесты. Модуль клиент-безопасный.
 */
import source from "../content/pipelines/sales/default.json" with { type: "json" };
import { PLATFORM_SALES_STAGES } from "./platform-sales-contract.ts";
import { strictRecord, type StrictContentCtx } from "./strict-content.ts";

/** Колонки доски продаж по порядку: рабочие этапы (`stage_key`) и «Переданы». */
export const SALES_PIPELINE_STEP_KEYS = Object.freeze([...PLATFORM_SALES_STAGES, "handed_off"] as const);
export type SalesPipelineStepKey = (typeof SALES_PIPELINE_STEP_KEYS)[number];

export type SalesPipelineStep = Readonly<{ key: SalesPipelineStepKey; label: string }>;

const LABEL_MAX = 40;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

class SalesPipelineContentError extends Error {
  constructor(path: string, reason: string) {
    super(`sales pipeline default: ${path}: ${reason}`);
    this.name = "SalesPipelineContentError";
  }
}

/** Строгий разбор файла. Экспортирован для тестов; экраны берут готовые шаги функциями ниже. */
export function parseSalesPipelineFile(value: unknown): readonly SalesPipelineStep[] {
  const ctx: StrictContentCtx = {
    file: "default",
    fail: (path, reason) => {
      throw new SalesPipelineContentError(path, reason);
    },
  };
  const root = strictRecord(ctx, value, "$", ["schemaVersion", "pipeline", "steps"]);
  if (root.schemaVersion !== 1) ctx.fail("$.schemaVersion", "not 1");
  if (root.pipeline !== "sales") ctx.fail("$.pipeline", "not sales");
  if (!Array.isArray(root.steps) || root.steps.length !== SALES_PIPELINE_STEP_KEYS.length) {
    ctx.fail("$.steps", `not ${SALES_PIPELINE_STEP_KEYS.length} steps`);
  }
  const labels = new Set<string>();
  return Object.freeze((root.steps as unknown[]).map((raw, index): SalesPipelineStep => {
    const path = `$.steps[${index}]`;
    const step = strictRecord(ctx, raw, path, ["key", "label"]);
    const key = SALES_PIPELINE_STEP_KEYS[index]!;
    if (step.key !== key) ctx.fail(`${path}.key`, `not ${key} (the set and order are the database rule)`);
    const label = step.label;
    if (typeof label !== "string" || label.length === 0 || label !== label.trim() || /\s{2,}/u.test(label)
      || label.length > LABEL_MAX || CONTROL.test(label)) {
      ctx.fail(`${path}.label`, `empty, untrimmed or longer than ${LABEL_MAX}`);
    }
    if (labels.has(label as string)) ctx.fail(`${path}.label`, "duplicate label");
    labels.add(label as string);
    return Object.freeze({ key, label: label as string });
  }));
}

const STEPS = parseSalesPipelineFile(source);

/** Шаги доски продаж по порядку колонок. */
export function salesPipelineSteps(): readonly SalesPipelineStep[] {
  return STEPS;
}

/** Слова этапов продаж по ключу — для таблиц «Маркетинга» и проверок; порядок — порядок колонок. */
export const SALES_STAGE_TITLE: Readonly<Record<SalesPipelineStepKey, string>> = Object.freeze(
  Object.fromEntries(STEPS.map((step) => [step.key, step.label])) as Record<SalesPipelineStepKey, string>,
);

/** Убранный из воронки шаг: колонки у него нет, слово нужно только строке истории («Этап: Связались»). */
const PAST_STAGE_TITLE: Readonly<Record<string, string>> = Object.freeze({ contacting: "Связались" });

/** Название этапа продаж, как у колонки доски или в истории; `null` — не этап продаж (сырой ключ на экран не попадает). */
export function salesStage(key: string | null | undefined): string | null {
  if (key == null) return null;
  if (Object.hasOwn(SALES_STAGE_TITLE, key)) return SALES_STAGE_TITLE[key as SalesPipelineStepKey];
  return Object.hasOwn(PAST_STAGE_TITLE, key) ? PAST_STAGE_TITLE[key]! : null;
}

/** Слово для лида, которого ещё никому не дали: так называется колонка доски перед первым этапом. */
export const SALES_UNSORTED_TITLE = "Неразобранное";

/** Тестовый лид (пометка 385) стоит на доске со своей меткой, но ни в одно число воронки не входит (№46). */
export function countedLeads(leads: readonly Readonly<{ isTest?: boolean }>[]): number {
  return leads.reduce((sum, lead) => sum + (lead.isTest ? 0 : 1), 0);
}

/**
 * Лид первого этапа без ответственного никому не распределён, поэтому этапом «Лид распределён» его не подписываем
 * (владелец 28.12.2026). `owner`: кто ведёт лид; `null` — никто, `undefined` — не прочитано (тогда не утверждаем).
 */
export function isSalesUnsorted(stageKey: string | null | undefined, owner: unknown): boolean {
  return stageKey === "new" && owner === null;
}
