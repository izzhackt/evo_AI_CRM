/**
 * «Лиды и конверсия» на «Сегодня» отдела продаж (31.12.2026): периоды, источники, шаги и счёт по строкам базы. Чистая логика без
 * React и запросов. Кто «квалифицирован» и «передан», чьи лиды видны и в какой период они попали, решает база
 * (`staff_sales_conversion_v1`); здесь строки только складываются под открытую вкладку.
 */
import { SALES_STAGE_TITLE } from "../sales-pipeline-steps.ts";
import { isUuid } from "../uuid.ts";
import type { TodayBoard } from "./today-team.ts";
import type { TodaySelection } from "./today-view.ts";
import { FUNNEL_STEP } from "./wording.ts";

export const SALES_PERIODS = ["today", "week", "month"] as const;
export type SalesPeriod = (typeof SALES_PERIODS)[number];
/** `previous` — как назвать такой же по длине период перед этим, взятый к этому же часу. */
export const SALES_PERIOD_WORDS: Readonly<Record<SalesPeriod, Readonly<{ label: string; previous: string }>>> = {
  today: { label: "Сегодня", previous: "вчера к этому часу" },
  week: { label: "7 дней", previous: "прошлые 7 дней" },
  month: { label: "Месяц", previous: "прошлые 30 дней" },
};

export const SALES_SOURCES = ["whatsapp", "instagram", "website", "other", "amocrm", "calls"] as const;
export type SalesSource = (typeof SALES_SOURCES)[number];
/** Общий итог — обращения периода, и перенесённые из amoCRM. Карточки, заведённые телефонией, искажают конверсию и стоят отдельно. */
export const SALES_TOTAL_SOURCES: readonly SalesSource[] = ["whatsapp", "instagram", "website", "other", "amocrm"];
export type SalesSourceFilter = SalesSource | "total";
export const SALES_SOURCE_WORDS: Readonly<Record<SalesSourceFilter, string>> = {
  total: "Итого", whatsapp: "WhatsApp", instagram: "Instagram", website: "Сайт", other: "Прочее",
  amocrm: "Перенос из amoCRM", calls: "Звонки (авто)",
};

export const SALES_STEPS = ["leads", "qualified", "meeting", "met", "handed"] as const;
export type SalesStep = (typeof SALES_STEPS)[number];
/** Слова из общих словарей: «Лиды», «Квалифицированы», «Переданы» — как в остальных воронках, встречи — названия этапов доски. */
export const SALES_STEP_WORDS: Readonly<Record<SalesStep, string>> = {
  leads: FUNNEL_STEP.leads, qualified: FUNNEL_STEP.qualified, meeting: SALES_STAGE_TITLE.meeting_scheduled,
  met: SALES_STAGE_TITLE.meeting_completed, handed: FUNNEL_STEP.handed,
};

const COUNT_KEYS = [...SALES_STEPS, "previous"] as const;
export type SalesCounts = Readonly<Record<(typeof COUNT_KEYS)[number], number>>;
export type SalesRow = SalesCounts & Readonly<{ period: SalesPeriod; owner: string | null; source: SalesSource }>;
/** `team` — смотрящий видит весь отдел, `own` — только свои лиды. */
export type SalesConversion = Readonly<{ scope: "team" | "own"; today: string; rows: readonly SalesRow[] }>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** Ответ базы. Лишние поля не мешают; испорченная строка — отказ целиком: неполные числа хуже, чем их отсутствие. */
export function parseSalesConversion(value: unknown): SalesConversion | null {
  if (!isRecord(value) || (value.scope !== "team" && value.scope !== "own")) return null;
  if (typeof value.today !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value.today) || !Array.isArray(value.rows)) return null;
  const rows: SalesRow[] = [];
  for (const row of value.rows) {
    if (!isRecord(row) || !(SALES_PERIODS as readonly unknown[]).includes(row.period) || !(SALES_SOURCES as readonly unknown[]).includes(row.source)) return null;
    if (!(row.owner === null || isUuid(row.owner)) || !COUNT_KEYS.every((key) => isCount(row[key]))) return null;
    rows.push({
      period: row.period as SalesPeriod, source: row.source as SalesSource, owner: row.owner,
      ...(Object.fromEntries(COUNT_KEYS.map((key) => [key, row[key]])) as SalesCounts),
    });
  }
  return { scope: value.scope, today: value.today, rows };
}

/** Чьи лиды считать: весь отдел (`membershipId` null), одного сотрудника или ничьи. */
export type SalesOwner = Readonly<{ membershipId: string | null; unowned: boolean }>;
const EVERYONE: SalesOwner = { membershipId: null, unowned: false };

/**
 * Чьи цифры показывать на открытой вкладке; null — вкладка не про продажи, и карточки на ней нет. Тот, кому база отдаёт только свои
 * лиды, видит их и на вкладке всего отдела продаж (заголовок говорит «Мои»), а на вкладке другого человека и ничьих — ничего.
 */
export function salesOwner(
  scope: SalesConversion["scope"],
  { departments }: Pick<TodayBoard, "departments">,
  { who, department }: Pick<TodaySelection, "who" | "department">,
  actorMembershipId: string,
): SalesOwner | null {
  const own: SalesOwner = { membershipId: actorMembershipId, unowned: false };
  const single = departments.length === 1 && departments[0].section === "sales";
  if (scope === "own") {
    const whole = department ? department.section === "sales" && who === "sales" : single;
    return departments.length === 0 || who === "own" || whole ? own : null;
  }
  if (departments.length === 0) return EVERYONE;
  if (who === "own") return own;
  if (department) {
    if (department.section !== "sales") return null;
    if (who === "sales-none") return { membershipId: null, unowned: true };
    return who.startsWith("sales-") ? { membershipId: who.slice("sales-".length), unowned: false } : EVERYONE;
  }
  // «Весь отдел» единственного отдела.
  return single ? EVERYONE : null;
}

export function salesCounts(rows: readonly SalesRow[], period: SalesPeriod, owner: SalesOwner, source: SalesSourceFilter): SalesCounts {
  const total: Record<(typeof COUNT_KEYS)[number], number> = { leads: 0, qualified: 0, meeting: 0, met: 0, handed: 0, previous: 0 };
  for (const row of rows) {
    if (row.period !== period) continue;
    if (owner.unowned ? row.owner !== null : owner.membershipId !== null && row.owner !== owner.membershipId) continue;
    if (source === "total" ? !SALES_TOTAL_SOURCES.includes(row.source) : row.source !== source) continue;
    for (const key of COUNT_KEYS) total[key] += row[key];
  }
  return total;
}

/** Меньше десяти лидов — числом, без процента. */
export const SALES_MIN_BASE = 10;

/** Доля от лидов словами: «39 %». Ноль из многих — тоже число («0 %»), а на маленькой базе процента нет (null). */
export function salesShare(part: number, base: number): string | null {
  if (base < SALES_MIN_BASE) return null;
  const percent = (part / base) * 100;
  if (part > 0 && percent < 1) return "<1 %";
  return `${Math.min(Math.round(percent), part < base ? 99 : 100)} %`;
}

/** Лид за числом — то, что показывает список. */
export type SalesLead = Readonly<{ id: string; name: string; href: string; createdDay: string; stage: string | null; owner: string | null }>;
export const SALES_LEADS_PAGE = 50;

/** Открытый список за числом: он стоит на месте «Сегодня», поэтому весь отбор — в адресе после «#», рядом с вкладкой и числом. */
export type SalesList = Readonly<{ step: SalesStep; period: SalesPeriod; source: SalesSourceFilter }>;

/** Чужое или неполное значение — списка нет, открыта обычная страница. */
export function salesListAddress(hash: string): SalesList | null {
  const asked = new URLSearchParams(hash.replace(/^#/, ""));
  const step = asked.get("sales") as SalesStep, period = asked.get("period") as SalesPeriod, source = asked.get("source") as SalesSourceFilter;
  const known = SALES_STEPS.includes(step) && SALES_PERIODS.includes(period) && (source === "total" || SALES_SOURCES.includes(source as SalesSource));
  return known ? { step, period, source } : null;
}

/** Подпись открытого списка: период, источник и чьи лиды. */
export function salesListNote({ period, source }: SalesList, who: string | null): string {
  return [SALES_PERIOD_WORDS[period].label, source === "total" ? "без авто-звонков" : SALES_SOURCE_WORDS[source], who].filter(Boolean).join(" · ");
}

/** `back` — адрес той же страницы без списка (`todayHref`): вкладка и число группы остаются. */
export function salesListHref(back: string, list: SalesList): string {
  const [path, hash = ""] = back.split("#");
  const params = new URLSearchParams(hash);
  params.set("sales", list.step);
  params.set("period", list.period);
  params.set("source", list.source);
  return `${path}#${params}`;
}
