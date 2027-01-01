import type { AdmissionsBoardCabinet, AdmissionsBoardFacts, CaseTag, CaseTagOption } from "../case-tags-contract.ts";
import { isCaseTagId } from "../case-tags-contract.ts";
import type { AdmissionsPipelineRow } from "../platform-admissions-pipeline-contract.ts";

/**
 * Фильтры «Воронки поступления» сверх страны, куратора и поиска (решение владельца 04.12.2026: «теги и фильтр по тегам, для
 * остальных — базовые»): теги (один или несколько: дело с любым из них), набор, задачи (без открытых задач / просрочено) и
 * Портал (входил / не входил / не открыт; в коде и адресе — `cabinet`). Всё в адресе — ссылку можно отправить коллеге.
 *
 * Сведения — из уже прочитанной доски (набор, «просрочено») и одного чтения сведений доски по её делам (397: теги, открытые
 * задачи, Портал). Отбор — после чтения доски (до 400 дел, тот же предел, что у доски). Портал виден не всем (администратору
 * и куратору дела): дела, чьё состояние не показано, под фильтр «Портал» не попадают.
 *
 * Чего нет и почему: «Этап» — колонки доски и есть этапы (на телефоне — выбор «Этап»); «Оплата (долг / оплачено)» — нужно
 * отдельное чтение денег по каждому делу, его у доски нет (отдельный шаг).
 */
export const BOARD_TASK_FILTERS = ["none", "overdue"] as const;
export type BoardTaskFilter = (typeof BOARD_TASK_FILTERS)[number];
export const BOARD_CABINET_FILTERS = ["signed_in", "never", "none"] as const satisfies readonly AdmissionsBoardCabinet[];
/** Сколько тегов можно выбрать в адресе сразу. */
export const BOARD_TAG_FILTER_MAX = 10;
const INTAKE_MAX = 80;
const CONTROL = /[\u0000-\u001f\u007f]/u;

export type AdmissionsBoardFilterState = Readonly<{
  tags: readonly string[];
  intake: string | null;
  tasks: BoardTaskFilter | null;
  cabinet: AdmissionsBoardCabinet | null;
}>;

export const NO_BOARD_FILTERS: AdmissionsBoardFilterState = Object.freeze({ tags: [], intake: null, tasks: null, cabinet: null });

type Raw = string | readonly string[] | undefined;
const values = (raw: Raw): readonly string[] => (raw === undefined ? [] : typeof raw === "string" ? [raw] : raw).filter((value) => value !== "");
const single = (raw: Raw): string | null | undefined => {
  const list = values(raw);
  return list.length === 0 ? null : list.length === 1 ? list[0] : undefined;
};

/** Разбор адреса; любое чужое значение — `null` (страница отвечает 404, как на прежних фильтрах). */
export function parseAdmissionsBoardFilterState(params: Readonly<{ tag?: Raw; intake?: Raw; tasks?: Raw; cabinet?: Raw }>): AdmissionsBoardFilterState | null {
  const tags = [...new Set(values(params.tag).map((tag) => tag.toLowerCase()))];
  const intake = single(params.intake);
  const tasks = single(params.tasks);
  const cabinet = single(params.cabinet);
  if (tags.length > BOARD_TAG_FILTER_MAX || !tags.every(isCaseTagId) || intake === undefined || tasks === undefined || cabinet === undefined) return null;
  if (intake !== null && ([...intake].length > INTAKE_MAX || CONTROL.test(intake))) return null;
  if (tasks !== null && !(BOARD_TASK_FILTERS as readonly string[]).includes(tasks)) return null;
  if (cabinet !== null && !(BOARD_CABINET_FILTERS as readonly string[]).includes(cabinet)) return null;
  return { tags, intake: intake?.trim() || null, tasks: tasks as BoardTaskFilter | null, cabinet: cabinet as AdmissionsBoardCabinet | null };
}

export const boardFiltersActive = (filters: AdmissionsBoardFilterState): boolean =>
  filters.tags.length > 0 || filters.intake !== null || filters.tasks !== null || filters.cabinet !== null;

/** Параметры адреса фильтров (порядок постоянный: ссылки и возврат с дела совпадают). */
export function boardFilterParams(filters: AdmissionsBoardFilterState): readonly (readonly [string, string])[] {
  return [
    ...filters.tags.map((tag) => ["tag", tag] as const),
    ...(filters.intake !== null ? [["intake", filters.intake] as const] : []),
    ...(filters.tasks !== null ? [["tasks", filters.tasks] as const] : []),
    ...(filters.cabinet !== null ? [["cabinet", filters.cabinet] as const] : []),
  ];
}

export type AdmissionsBoardCard = AdmissionsPipelineRow & Readonly<{ tags?: readonly CaseTag[]; openTasks?: number }>;

/** Фильтры, которым нужны сведения доски (теги, «без задач», Портал). */
export const boardFactsFiltersActive = (filters: AdmissionsBoardFilterState): boolean =>
  filters.tags.length > 0 || filters.tasks === "none" || filters.cabinet !== null;

/**
 * Отбор дел доски и теги на карточках. Нет сведений по делу — фильтры по тегам, задачам и Порталу его не пропускают.
 * Сведения не прочитались совсем (`null`) — эти фильтры не применяются (страница говорит об этом), чтобы сбой чтения
 * не выглядел как «ничего не найдено».
 */
export function filterAdmissionsBoard(rows: readonly AdmissionsPipelineRow[], facts: ReadonlyMap<string, AdmissionsBoardFacts> | null, filters: AdmissionsBoardFilterState): readonly AdmissionsBoardCard[] {
  if (facts === null) return filterAdmissionsBoard(rows, new Map(), { ...filters, tags: [], tasks: filters.tasks === "none" ? null : filters.tasks, cabinet: null });
  const wanted = new Set(filters.tags);
  return rows.flatMap((row) => {
    const fact = facts.get(row.studentCaseId.toLowerCase());
    if (wanted.size > 0 && !fact?.tags.some((tag) => wanted.has(tag.id))) return [];
    if (filters.intake !== null && row.intakeLabel !== filters.intake) return [];
    if (filters.tasks === "overdue" && !row.overdue) return [];
    if (filters.tasks === "none" && (fact === undefined || fact.openTasks > 0)) return [];
    if (filters.cabinet !== null && fact?.cabinet !== filters.cabinet) return [];
    return [fact ? { ...row, tags: fact.tags, openTasks: fact.openTasks } : row];
  });
}

export type BoardFilterChoice = Readonly<{ key: string; label: string; filters: AdmissionsBoardFilterState; selected: boolean }>;

/**
 * Пункты меню панели «Фильтры». Тег — переключатель (нажатие ставит или снимает его в наборе), набор, задачи и Портал — один
 * выбор. Набор — только встречающиеся на доске; «Портал» — только если читатель видит состояние хоть у одного дела.
 */
export function admissionsBoardFilterChoices(input: Readonly<{
  filters: AdmissionsBoardFilterState;
  tagOptions: readonly CaseTagOption[];
  rows: readonly AdmissionsPipelineRow[];
  facts: ReadonlyMap<string, AdmissionsBoardFacts> | null;
}>): Readonly<{ tags: readonly BoardFilterChoice[]; intake: readonly BoardFilterChoice[]; tasks: readonly BoardFilterChoice[]; cabinet: readonly BoardFilterChoice[] }> {
  const { filters } = input;
  const toggle = (id: string) => (filters.tags.includes(id) ? filters.tags.filter((tag) => tag !== id) : [...filters.tags, id]);
  // Выбранный в адресе тег, которого нет в списке (список не прочитался или ссылка старая), не пропадает из меню.
  const unknown = filters.tags.filter((id) => !input.tagOptions.some((tag) => tag.id === id));
  const tagOptions = input.tagOptions.length > 0 || filters.tags.length > 0 ? [
    { key: "all", label: "Все теги", filters: { ...filters, tags: [] }, selected: filters.tags.length === 0 },
    ...input.tagOptions.map((tag) => ({ key: tag.id, label: tag.name, filters: { ...filters, tags: toggle(tag.id) }, selected: filters.tags.includes(tag.id) })),
    ...unknown.map((id) => ({ key: id, label: "Выбранный тег", filters: { ...filters, tags: toggle(id) }, selected: true })),
  ] : [];
  const intakes = [...new Set(input.rows.map((row) => row.intakeLabel).filter((label): label is string => label !== null))].sort((a, b) => a.localeCompare(b, "ru"));
  if (filters.intake !== null && !intakes.includes(filters.intake)) intakes.push(filters.intake);
  const intake = intakes.length > 0 ? [
    { key: "all", label: "Все наборы", filters: { ...filters, intake: null }, selected: filters.intake === null },
    ...intakes.map((label) => ({ key: label, label, filters: { ...filters, intake: label }, selected: filters.intake === label })),
  ] : [];
  const tasks = [
    { key: "all", label: "Все", filters: { ...filters, tasks: null }, selected: filters.tasks === null },
    { key: "none", label: "Без задач", filters: { ...filters, tasks: "none" as const }, selected: filters.tasks === "none" },
    { key: "overdue", label: "Просрочено", filters: { ...filters, tasks: "overdue" as const }, selected: filters.tasks === "overdue" },
  ];
  const seesCabinets = [...(input.facts?.values() ?? [])].some((fact) => fact.cabinet !== null) || filters.cabinet !== null;
  const cabinetWords: Readonly<Record<AdmissionsBoardCabinet, string>> = { signed_in: "Входил", never: "Не входил", none: "Портал не открыт" };
  const cabinet = seesCabinets ? [
    { key: "all", label: "Все", filters: { ...filters, cabinet: null }, selected: filters.cabinet === null },
    ...BOARD_CABINET_FILTERS.map((value) => ({ key: value, label: cabinetWords[value], filters: { ...filters, cabinet: value }, selected: filters.cabinet === value })),
  ] : [];
  return { tags: tagOptions, intake, tasks, cabinet };
}
