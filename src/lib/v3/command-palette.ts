/**
 * Ctrl+K / ⌘K (Э7 плана редизайна): разделы, действие «Создать задачу» и
 * поиск студентов и лидов. Файл чистый — без запросов и без React: разделы
 * отбирает `buildV3Navigation` (права маршрутов), поиск получает чтения
 * снаружи (`command-palette-actions.ts` — настоящие, тест — синтетические).
 * Правило одно: в результатах только то, что роль может открыть той же
 * страницей. Студенты — роли с `admissions.read` и только дела с полным
 * доступом; лиды — у тех, кто ведёт продажи (`staffWorksSales`): куратор ищет
 * студентов; обе группы ведут в `/profile`, чей маршрут тоже должен быть
 * открыт. Просмотр роли — по правам роли (`staffPresentationCan`), как у страниц.
 */
import type { ActivePlatformActor } from "../platform-auth.ts";
import { staffCanAccessRoute, staffPresentationCan, staffWorksSales } from "../platform-access.ts";
import type { V3Navigation, V3NavigationLink } from "./navigation.ts";
import { salesStageChip } from "./stages.ts";
import { caseCountry, caseDegree } from "./wording.ts";
import { hasSearchText, SEARCH_LEVEL, searchLevel } from "../search-match.ts";

/** Поиск начинается с двух символов: один символ находит почти всех. */
export const PALETTE_MIN_QUERY = 2;
/** Строк в группе результатов; больше — «уточните запрос». */
export const PALETTE_GROUP_LIMIT = 6;
export const PALETTE_MAX_QUERY = 200;

/** `details` — вторая строка: то, чем различаются лиды с одним именем (№60). */
export type PaletteRow = Readonly<{ id: string; label: string; meta: string | null; details?: readonly string[]; href: string }>;
export type PaletteGroupRead = Readonly<{
  /** hidden — роли группа не положена; unavailable — чтение не удалось. */
  status: "ready" | "hidden" | "unavailable";
  rows: readonly PaletteRow[];
  /** Совпадений больше, чем показано. */
  more: boolean;
}>;
export type PaletteSearch = Readonly<{
  status: "ready" | "invalid";
  query: string;
  students: PaletteGroupRead;
  leads: PaletteGroupRead;
}>;

export type PaletteStudentCase = Readonly<{
  access: "full" | "sales_summary";
  studentCaseId: string;
  studentDisplayName: string;
  targetCountry: string | null;
  targetDegree: string | null;
  state: "pending" | "active" | "closed";
}>;
/** Этап, ответственный и телефон — то, что сотрудник и так видит на странице этого лида. */
export type PaletteLead = Readonly<{
  leadId: string;
  clientDisplayName: string | null;
  stageKey?: string;
  ownerMembershipId?: string | null;
  phone?: string | null;
}>;

/** Чтения поиска: запрос и предел строк; «ещё» — есть ли следующая страница. */
export type PaletteReaders = Readonly<{
  students: (actor: ActivePlatformActor, query: string, limit: number) => Promise<Readonly<{ rows: readonly PaletteStudentCase[]; hasNext: boolean }>>;
  leads: (actor: ActivePlatformActor, query: string, limit: number) => Promise<Readonly<{ rows: readonly PaletteLead[]; hasNext: boolean }>>;
}>;

export function paletteSearchAccess(actor: ActivePlatformActor): Readonly<{ students: boolean; leads: boolean }> {
  const profile = staffCanAccessRoute(actor, "/profile");
  return {
    students: profile && staffPresentationCan(actor, "admissions.read"),
    leads: profile && staffPresentationCan(actor, "sales.read") && staffWorksSales(actor),
  };
}

const CONTROL = /[\u0000-\u001f\u007f]/u;

/** Есть ли в запросе буквы или цифры: из одних знаков ничего не ищется. */
export function paletteHasText(query: string): boolean {
  return /[\p{L}\p{N}]/u.test(query);
}

/** null — запрос не годится (короче двух символов, длиннее предела, управляющие символы, одни знаки). */
export function paletteQuery(value: unknown): string | null {
  if (typeof value !== "string" || CONTROL.test(value)) return null;
  const query = value.trim().replace(/\s+/gu, " ");
  return query.length >= PALETTE_MIN_QUERY && query.length <= PALETTE_MAX_QUERY && paletteHasText(query) ? query : null;
}

const STATE_WORD: Readonly<Record<PaletteStudentCase["state"], string | null>> = {
  active: null,
  pending: "ожидает начала",
  closed: "закрыто",
};

export function paletteStudentRow(row: PaletteStudentCase): PaletteRow {
  const meta = [caseCountry(row.targetCountry), caseDegree(row.targetDegree), STATE_WORD[row.state]].filter(Boolean).join(" · ");
  return {
    id: row.studentCaseId,
    label: row.studentDisplayName,
    meta: meta || null,
    href: `/profile?case=${encodeURIComponent(row.studentCaseId)}`,
  };
}

/** «тел. …46 64» — конец номера (полного или прежней маски): различает тёзок, номер целиком не повторяет. */
function phoneTail(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/gu, "");
  return digits.length >= 7 ? `тел. …${digits.slice(-4, -2)} ${digits.slice(-2)}` : null;
}

export function paletteLeadRow(row: PaletteLead): PaletteRow {
  const stage = row.stageKey ? salesStageChip(row.stageKey, row.ownerMembershipId)?.label : null;
  const details = [stage, phoneTail(row.phone)].filter((part): part is string => Boolean(part));
  // Почта и телефон вместо имени не показываются: имени нет — так и сказано.
  return {
    id: row.leadId,
    label: row.clientDisplayName ?? "Лид без имени",
    meta: null,
    ...(details.length ? { details } : {}),
    href: `/profile?id=${encodeURIComponent(row.leadId)}`,
  };
}

const HIDDEN: PaletteGroupRead = Object.freeze({ status: "hidden", rows: Object.freeze([]), more: false });
const UNAVAILABLE: PaletteGroupRead = Object.freeze({ status: "unavailable", rows: Object.freeze([]), more: false });

async function readGroup<Row>(
  allowed: boolean,
  read: () => Promise<Readonly<{ rows: readonly Row[]; hasNext: boolean }>>,
  keep: (row: Row) => boolean,
  toRow: (row: Row) => PaletteRow,
): Promise<PaletteGroupRead> {
  if (!allowed) return HIDDEN;
  try {
    const page = await read();
    const rows = page.rows.filter(keep);
    return {
      status: "ready",
      rows: rows.slice(0, PALETTE_GROUP_LIMIT).map(toRow),
      more: page.hasNext || rows.length > PALETTE_GROUP_LIMIT,
    };
  } catch {
    return UNAVAILABLE;
  }
}

/**
 * Поиск Ctrl+K. Каждая группа читается только если роль её открывает;
 * студенты — только дела с полным доступом (краткая сводка продаж дело не
 * открывает). Сбой одной группы не гасит другую.
 */
export async function searchCommandPalette(actor: ActivePlatformActor, value: unknown, readers: PaletteReaders): Promise<PaletteSearch> {
  const query = paletteQuery(value);
  if (query === null) return { status: "invalid", query: typeof value === "string" ? value : "", students: HIDDEN, leads: HIDDEN };
  const access = paletteSearchAccess(actor);
  // Одна строка сверх предела — чтобы честно сказать «есть ещё».
  const limit = PALETTE_GROUP_LIMIT + 1;
  const [students, leads] = await Promise.all([
    readGroup(access.students, () => readers.students(actor, query, limit), (row) => row.access === "full", paletteStudentRow),
    readGroup(access.leads, () => readers.leads(actor, query, limit), () => true, paletteLeadRow),
  ]);
  return { status: "ready", query, students, leads };
}

export type PaletteDestination = Readonly<{ id: string; label: string; group: string; href: string }>;

/**
 * Разделы меню, которые роль открывает, — те же ссылки, что в меню
 * (`buildV3Navigation`), с названием отдела для различения.
 */
export function paletteDestinations(navigation: Pick<V3Navigation, "home" | "groups" | "sections" | "common" | "settings">): readonly PaletteDestination[] {
  const entry = (group: string) => (link: V3NavigationLink): PaletteDestination => ({ id: link.id, label: link.label, group, href: link.href });
  return [
    ...(navigation.home ? [entry("")(navigation.home)] : []),
    ...navigation.groups.flatMap((group) => group.links.map(entry(group.label))),
    // Разделы верхнего уровня без отдела, как «Сегодня» и «Настройки».
    ...navigation.sections.map(entry("")),
    ...navigation.common.map(entry("Общее")),
    ...(navigation.settings ? [entry("")(navigation.settings)] : []),
  ];
}

/**
 * Совпадение названия или отдела общим поиском (`src/lib/search-match.ts`): начало слова («зад» → «Задачи», «вор» → обе
 * «Воронки»), опечатка, ё = е и латиница. Подстрока внутри слова здесь не считается: разделов два десятка, и «ск» нашло бы
 * половину. Пустой запрос подходит всем, запрос из одних знаков — никому.
 */
export function paletteMatches(query: string, ...texts: readonly string[]): boolean {
  // `paletteHasText` смотрит на сам запрос: «№» при разложении превращается в «no», а букв в нём нет.
  if (query.trim() && (!paletteHasText(query) || !hasSearchText(query))) return false;
  const level = searchLevel(query, ...texts);
  return level !== null && level !== SEARCH_LEVEL.substring;
}

/** Ctrl+K / ⌘K на любой раскладке: русская «л» — та же клавиша K (`code`). */
export function isPaletteShortcut(event: Readonly<{ key: string; code: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }>): boolean {
  return (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey
    && (event.key.toLowerCase() === "k" || event.code === "KeyK");
}
