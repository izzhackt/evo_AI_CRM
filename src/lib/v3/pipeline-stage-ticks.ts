import { PLATFORM_SALES_PAST_STAGES, PLATFORM_SALES_STAGES, type PlatformSalesStage } from "../platform-sales-contract.ts";

/**
 * Какие этапы «Воронки продаж» отмечены в «Фильтрах» (владелец 28.12.2026: «чтобы какие-то этапы tick делать»). Выбор живёт в адресе,
 * `?stage=`, и читается одинаково страницей, доской и возвратом из карточки лида:
 *
 * - нет параметра (или `all`) — все рабочие этапы, «Проваленные» не отмечены;
 * - `new` — один этап, как в прежних ссылках; `new.qualified` — несколько (точка в адресе не кодируется);
 * - `all.closed` — все рабочие и «Проваленные»;
 * - `none` — снято всё;
 * - `handed_off` — «Переданы»: в списке галочек их нет, но прежний адрес работает.
 */
export type StageTick = "unsorted" | PlatformSalesStage | "closed";
export type StageView = Readonly<{ handed: boolean; ticks: readonly StageTick[] }>;

/** Рабочие этапы доски слева направо: «Неразобранное», затем шаги воронки. */
export const WORKING_TICKS: readonly StageTick[] = Object.freeze(["unsorted", ...PLATFORM_SALES_STAGES]);
const ALL_TICKS: readonly StageTick[] = Object.freeze([...WORKING_TICKS, "closed"]);

export const DEFAULT_STAGE_VIEW: StageView = Object.freeze({ handed: false, ticks: WORKING_TICKS });

const viewOf = (ticks: ReadonlySet<StageTick>): StageView => ({ handed: false, ticks: ALL_TICKS.filter((key) => ticks.has(key)) });

/** Разбор `?stage=`; `null` — значения, которого доска не знает. */
export function parseStageView(raw: string | null | undefined): StageView | null {
  const value = raw ?? "";
  if (value === "" || value === "all") return DEFAULT_STAGE_VIEW;
  if (value === "none") return { handed: false, ticks: [] };
  if (value === "handed_off") return { handed: true, ticks: [] };
  const ticks = new Set<StageTick>();
  for (const part of value.split(".")) {
    // Старая закладка на убранный шаг («Связались») открывает всю доску, а не «не найдено».
    if (part === "all" || (PLATFORM_SALES_PAST_STAGES as readonly string[]).includes(part)) {
      for (const key of WORKING_TICKS) ticks.add(key);
      continue;
    }
    const known = ALL_TICKS.find((key) => key === part);
    if (known === undefined) return null;
    ticks.add(known);
  }
  return viewOf(ticks);
}

/** Значение `?stage=` для этого выбора; `null` — выбор по умолчанию, параметра в адресе нет. */
export function stageViewParam({ handed, ticks }: StageView): string | null {
  if (handed) return "handed_off";
  if (ticks.length === 0) return "none";
  const closed = ticks.includes("closed");
  if (WORKING_TICKS.every((key) => ticks.includes(key))) return closed ? "all.closed" : null;
  return ticks.join(".");
}

/**
 * Галочка этапа поставлена или снята. Из «Переданных» первая галочка открывает только этот этап. `hasUnsorted` — у сотрудника есть
 * строка «Неразобранное»: без неё «все рабочие» — это все остальные, и выбор снова становится выбором по умолчанию.
 */
export function toggleStageTick(view: StageView, key: StageTick, hasUnsorted: boolean): StageView {
  const ticks = new Set(view.ticks);
  if (!ticks.delete(key)) ticks.add(key);
  if (!hasUnsorted) {
    ticks.delete("unsorted");
    if (PLATFORM_SALES_STAGES.every((stage) => ticks.has(stage))) ticks.add("unsorted");
  }
  return viewOf(ticks);
}

/** Верхняя строка списка: что-то отмечено — снять всё, ничего — отметить рабочие этапы («Проваленные» отмечают сами). */
export const toggleAllStageTicks = (view: StageView): StageView => (view.ticks.length > 0 ? { handed: false, ticks: [] } : DEFAULT_STAGE_VIEW);
