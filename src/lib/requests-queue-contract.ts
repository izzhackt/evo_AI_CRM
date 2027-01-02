import { PLATFORM_SALES_STAGES, type PlatformSalesStage } from "./platform-sales-contract.ts";
import type { StudentApplication } from "./student-application-contract.ts";

/**
 * «Заявки» (Э3, 27.09.2026): контракт чтения `platform.staff_requests_queue_v5`
 * (с 28.12.2026: лиды из Instagram, читает только администратор).
 * Вкладка — источник, состояние — «Ждут разбора» или «Все»;
 * ждёт разбора лид без ответственного и не переданный, анкета `pending`,
 * консультация `requested`. Числа вкладок приходят из чтения при выбранном
 * состоянии; вид, который роль не читает, числа не имеет (null), а не ноль.
 *
 * Вкладка «Звонки» (`phone_call`) — лиды по звонкам (неизвестный номер, T9). Она есть
 * только при включённом `ui_enabled` телефонии и праве читать лиды: ответ несёт
 * `phoneCalls`, и без него звонков в чтении нет вовсе (ни строк, ни числа), чтобы слияние
 * кода ничего не открывало до приёмки (план телефонии §9.1).
 */

/** Источники лидов очереди (`platform.leads.source_key`), в порядке вкладок. */
export const REQUEST_LEAD_SOURCES = ["website", "whatsapp", "instagram", "phone_call", "chinese_lesson"] as const;
export type RequestLeadSource = typeof REQUEST_LEAD_SOURCES[number];
/** Лид по записи на курс китайского (`chinese_course`) стоит во вкладке «Китайский» рядом с записью на урок. */
export type RequestRowLeadSource = RequestLeadSource | "chinese_course";
/** Вкладка лида по его источнику; `null` — не источник очереди. */
export function requestLeadTab(source: unknown): RequestLeadSource | null {
  if (source === "chinese_course") return "chinese_lesson";
  return REQUEST_LEAD_SOURCES.includes(source as RequestLeadSource) ? (source as RequestLeadSource) : null;
}
export const REQUEST_SOURCE_FILTERS = ["all", ...REQUEST_LEAD_SOURCES, "platform_application", "portal_consultation"] as const;
export type RequestSourceFilter = typeof REQUEST_SOURCE_FILTERS[number];
export const REQUEST_STATUS_FILTERS = ["waiting", "all"] as const;
export type RequestStatusFilter = typeof REQUEST_STATUS_FILTERS[number];
export const REQUEST_KINDS = ["lead", "application", "consultation"] as const;
export type RequestKind = typeof REQUEST_KINDS[number];
export type RequestKindState = "ready" | "forbidden";
/** Ключи чисел вкладок: у лидов — по источнику, у анкет и консультаций — по одному. */
export const REQUEST_TABS = [...REQUEST_LEAD_SOURCES, "application", "consultation"] as const;
export type RequestTab = typeof REQUEST_TABS[number];
export const REQUEST_TAB_SOURCE: Readonly<Record<RequestTab, Exclude<RequestSourceFilter, "all">>> = {
  website: "website", whatsapp: "whatsapp", instagram: "instagram", phone_call: "phone_call", chinese_lesson: "chinese_lesson", application: "platform_application", consultation: "portal_consultation",
};
const TAB_KIND: Readonly<Record<RequestTab, RequestKind>> = {
  website: "lead", whatsapp: "lead", instagram: "lead", phone_call: "lead", chinese_lesson: "lead", application: "application", consultation: "consultation",
};
export const REQUESTS_PAGE_SIZE = 50;

export type RequestFilters = Readonly<{
  source: RequestSourceFilter;
  status: RequestStatusFilter;
  limit: number;
}>;
export type RequestCursor = RequestFilters & Readonly<{
  v: 3; direction: "next" | "previous"; timestamp: string; kind: RequestKind; id: string;
}>;
/**
 * Выбор страницы: курсор («Предыдущая / Следующая страница» — от границы показанной страницы) или номер страницы (377, `page`,
 * с 1): смещение `(page − 1) × limit`. Вместе не бывают.
 */
export type RequestSelection = RequestFilters & Readonly<{ cursor: RequestCursor | null; page?: number }>;
/** Самая дальняя страница, которую можно открыть номером (предел смещения 377 — 50 000 строк). */
export const REQUESTS_MAX_PAGE = 1000;
export type ConsultationRow = Readonly<{
  id: string; status: "requested" | "handled"; studentName: string;
  institutionId: string | null; institutionName: string | null; note: string | null;
  requestedAt: string; handledAt: string | null; handledByName: string | null;
}>;
/** Ответственный лида. Имени может не быть (профиль без имени): тогда — только «назначен». */
export type RequestLeadOwner = Readonly<{ membershipId: string; name: string | null }>;
/**
 * «Можно взять»: сервер принял бы смотрящего ответственным этого лида той же
 * командой, что у формы решения доски (`mutate_sales_lead_workflow`). Поля —
 * то, что команда требует повторить без изменений.
 */
export type RequestLeadTake = Readonly<{
  workflowVersion: string;
  stageKey: PlatformSalesStage;
  nextActionText: string | null;
  nextActionDueDate: string | null;
}>;
type RowBase = Readonly<{ id: string; occurredAt: string; personName: string }>;
export type RequestLeadRow = RowBase & Readonly<{
  kind: "lead"; source: RequestRowLeadSource; email: string | null; phone: string | null; leadId: string;
  owner: RequestLeadOwner | null; handedOff: boolean; take: RequestLeadTake | null;
}>;
export type RequestApplicationRow = RowBase & Readonly<{
  kind: "application"; source: "platform_application"; email: string; leadId: string | null; application: StudentApplication;
}>;
export type RequestConsultationRow = RowBase & Readonly<{
  kind: "consultation"; source: "portal_consultation"; consultation: ConsultationRow;
}>;
export type RequestRow = RequestLeadRow | RequestApplicationRow | RequestConsultationRow;
export type RequestsQueue = Readonly<{
  rows: readonly RequestRow[];
  states: Readonly<Record<RequestKind, RequestKindState>>;
  /** Звонки входят в чтение: телефония включена для сотрудников (`ui_enabled`) и роль читает лиды. */
  phoneCalls: boolean;
  counts: Readonly<Record<RequestTab, number | null>>;
  /** Последняя заявка выбранного источника в любом состоянии; null — заявок не было. */
  latestAt: string | null;
  nextCursor: RequestCursor | null; previousCursor: RequestCursor | null;
  /** Сколько строк отбора стоит до первой строки страницы (377): номер текущей страницы = offset / limit + 1. */
  offset: number;
}>;

function invalid(): never { throw new Error("Requests queue unavailable."); }
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function keys(value: unknown, expected: string): value is Record<string, unknown> {
  return record(value) && Object.keys(value).sort().join(",") === expected;
}
function uuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(value);
}
function text(value: unknown, max: number): value is string { return typeof value === "string" && value.length <= max; }
function timestamp(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/u.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 23) === value.slice(0, 23);
}
function date(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value)
    && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
}
function sameFilters(value: Record<string, unknown>, filters: RequestFilters): boolean {
  return value.source === filters.source && value.status === filters.status && value.limit === filters.limit;
}
export function isLeadSource(source: string | null): source is RequestRowLeadSource {
  return requestLeadTab(source) !== null;
}
export function requestKindOfSource(source: Exclude<RequestSourceFilter, "all">): RequestKind {
  return isLeadSource(source) ? "lead" : source === "platform_application" ? "application" : "consultation";
}
export function requestKindSelected(kind: RequestKind, source: RequestSourceFilter): boolean {
  return source === "all" || requestKindOfSource(source) === kind;
}
export function parseRequestCursor(value: unknown, filters: RequestFilters): RequestCursor {
  if (!keys(value, "direction,id,kind,limit,source,status,timestamp,v")
    || value.v !== 3 || !sameFilters(value, filters)
    || (value.direction !== "next" && value.direction !== "previous")
    || !REQUEST_KINDS.includes(value.kind as RequestKind) || !requestKindSelected(value.kind as RequestKind, filters.source)
    || !timestamp(value.timestamp) || !uuid(value.id)) return invalid();
  return value as RequestCursor;
}
export function encodeRequestCursor(cursor: RequestCursor): string {
  return btoa(JSON.stringify(cursor)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}
export function decodeRequestCursor(token: string, filters: RequestFilters): RequestCursor {
  if (token.length > 1000 || !/^[A-Za-z0-9_-]+$/u.test(token)) return invalid();
  try {
    const raw = atob(token.replaceAll("-", "+").replaceAll("_", "/"));
    if (btoa(raw).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "") !== token) return invalid();
    return parseRequestCursor(JSON.parse(raw), filters);
  } catch { return invalid(); }
}
export function parseRequestSelection(params: Readonly<Record<string, string | readonly string[] | undefined>>): RequestSelection {
  const source = params.source ?? "all";
  const status = params.status ?? "waiting";
  const limit = params.limit === undefined ? REQUESTS_PAGE_SIZE
    : typeof params.limit === "string" && /^[1-9]\d?$/u.test(params.limit) ? Number(params.limit) : NaN;
  if (!REQUEST_SOURCE_FILTERS.includes(source as RequestSourceFilter)
    || !REQUEST_STATUS_FILTERS.includes(status as RequestStatusFilter)
    || !Number.isInteger(limit) || limit < 1 || limit > REQUESTS_PAGE_SIZE
    || (params.cursor !== undefined && typeof params.cursor !== "string")
    || (params.page !== undefined && (typeof params.page !== "string" || !/^[1-9]\d{0,3}$/u.test(params.page) || Number(params.page) > REQUESTS_MAX_PAGE))
    || (params.page !== undefined && params.cursor !== undefined)) return invalid();
  const filters: RequestFilters = { source: source as RequestSourceFilter, status: status as RequestStatusFilter, limit };
  const page = params.page === undefined ? 1 : Number(params.page);
  return { ...filters, cursor: params.cursor === undefined ? null : decodeRequestCursor(params.cursor as string, filters), ...(page > 1 ? { page } : {}) };
}
/** Адрес очереди; `open` — запись в правой панели («kind:id»). */
export function requestsHref(selection: RequestSelection, open: string | null = null): string {
  const params = new URLSearchParams();
  if (selection.source !== "all") params.set("source", selection.source);
  if (selection.status !== "waiting") params.set("status", selection.status);
  if (selection.limit !== REQUESTS_PAGE_SIZE) params.set("limit", String(selection.limit));
  if (selection.cursor) params.set("cursor", encodeRequestCursor(selection.cursor));
  else if (selection.page && selection.page > 1) params.set("page", String(selection.page));
  if (open) params.set("open", open);
  return `/requests${params.size ? `?${params}` : ""}`;
}
/**
 * Выбрана не первая страница: курсором («Следующая / Предыдущая») или номером (377, `?page=3`). Пустая такая страница —
 * «очередь изменилась, пока её листали», а не «заявок нет»: заявки могут ждать на первой.
 */
export function requestsPastFirstPage(selection: RequestSelection): boolean {
  return Boolean(selection.cursor) || (selection.page ?? 1) > 1;
}
/** Номера рядом с текущей: первая, последняя и по две с каждой стороны, пропуски — «…». */
export function pagerNumbers(current: number, last: number): readonly (number | "gap")[] {
  const wanted = new Set([1, last, current - 2, current - 1, current, current + 1, current + 2].filter((page) => page >= 1 && page <= last));
  const sorted = [...wanted].sort((a, b) => a - b);
  return sorted.flatMap((page, index) => (index > 0 && page - sorted[index - 1] > 1 ? ["gap" as const, page] : [page]));
}

/** Запись правой панели из адреса: «lead|application|consultation:uuid», иначе null. */
export function parseRequestOpen(value: unknown): Readonly<{ kind: RequestKind; id: string }> | null {
  if (typeof value !== "string") return null;
  const [kind, id, extra] = value.split(":");
  return extra === undefined && REQUEST_KINDS.includes(kind as RequestKind) && uuid(id) ? { kind: kind as RequestKind, id } : null;
}
export function requestOpenKey(row: Pick<RequestRow, "kind" | "id">): string {
  return `${row.kind}:${row.id}`;
}
export function parseRequestsReturnTo(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 1600 || !/^\/requests(?:\?|$)/u.test(value)) return null;
  try {
    const url = new URL(value, "https://internal.invalid");
    if (url.pathname !== "/requests" || url.hash || url.origin !== "https://internal.invalid") return null;
    const params: Record<string, string> = {};
    for (const [key, val] of url.searchParams) {
      if (!["source", "status", "limit", "cursor", "page"].includes(key) || key in params) return null;
      params[key] = val;
    }
    return requestsHref(parseRequestSelection(params));
  } catch { return null; }
}
/**
 * Числа вкладок. «Все» — сумма видов, которые роль читает (это и есть то, что
 * показывает вкладка «Все»); ни одного читаемого вида — числа нет.
 */
export function requestTabCount(counts: RequestsQueue["counts"], source: RequestSourceFilter): number | null {
  if (source !== "all") {
    const tab = REQUEST_TABS.find((key) => REQUEST_TAB_SOURCE[key] === source)!;
    return counts[tab];
  }
  const known = REQUEST_TABS.map((tab) => counts[tab]).filter((count): count is number => count !== null);
  return known.length ? known.reduce((total, count) => total + count, 0) : null;
}
type Position = { timestamp: string; kind: RequestKind; id: string };
function compare(a: Position, b: Position): number {
  // Fixed UTC microseconds and ASCII kind/UUID use PostgreSQL's C ordering.
  for (const key of ["timestamp", "kind", "id"] as const) {
    if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1;
  }
  return 0;
}
function position(row: RequestRow): Position { return { timestamp: row.occurredAt, kind: row.kind, id: row.id }; }
/** Вкладка строки: у лида — его источник, у анкеты и консультации — их вид. */
export function requestRowTab(row: Pick<RequestRow, "kind" | "source">): RequestTab {
  return requestLeadTab(row.source) ?? (row.kind === "application" ? "application" : "consultation");
}
function selectedTabs(source: RequestSourceFilter): readonly RequestTab[] {
  return source === "all" ? REQUEST_TABS : REQUEST_TABS.filter((tab) => REQUEST_TAB_SOURCE[tab] === source);
}

function parseOwner(value: unknown): RequestLeadOwner | null {
  if (value === null) return null;
  if (!keys(value, "membershipId,name") || !uuid(value.membershipId)
    || (value.name !== null && (!text(value.name, 500) || !value.name.trim()))) return invalid();
  return { membershipId: value.membershipId, name: value.name as string | null };
}
function parseTake(value: unknown): RequestLeadTake | null {
  if (value === null) return null;
  if (!keys(value, "nextActionDueDate,nextActionText,stageKey,workflowVersion")
    || typeof value.workflowVersion !== "string" || !/^[1-9]\d{0,18}$/u.test(value.workflowVersion)
    || !PLATFORM_SALES_STAGES.includes(value.stageKey as PlatformSalesStage)
    || (value.nextActionText !== null && (!text(value.nextActionText, 500) || !value.nextActionText.trim()))
    || (value.nextActionDueDate !== null && !date(value.nextActionDueDate))
    || (value.nextActionText === null) !== (value.nextActionDueDate === null)) return invalid();
  return {
    workflowVersion: value.workflowVersion, stageKey: value.stageKey as PlatformSalesStage,
    nextActionText: value.nextActionText as string | null, nextActionDueDate: value.nextActionDueDate as string | null,
  };
}

export function parseRequestsQueue(
  value: unknown, organizationId: string, selection: RequestSelection,
  decodeApplication: (raw: unknown) => StudentApplication,
  decodeConsultation: (raw: unknown) => ConsultationRow,
): RequestsQueue {
  if (!keys(value, "counts,latestAt,limit,nextCursor,offset,organizationId,phoneCalls,previousCursor,rows,source,states,status,version")
    || value.version !== 5 || value.organizationId !== organizationId || !sameFilters(value, selection)
    || !Number.isSafeInteger(value.offset) || (value.offset as number) < 0
    || !keys(value.states, "application,consultation,lead")
    || !keys(value.counts, [...REQUEST_TABS].sort().join(","))
    || typeof value.phoneCalls !== "boolean"
    || (value.latestAt !== null && !timestamp(value.latestAt))
    || !Array.isArray(value.rows) || value.rows.length > selection.limit) return invalid();
  const states = value.states as Record<RequestKind, RequestKindState>;
  const counts = value.counts as RequestsQueue["counts"];
  const phoneCalls = value.phoneCalls as boolean;
  for (const kind of REQUEST_KINDS) if (states[kind] !== "ready" && states[kind] !== "forbidden") return invalid();
  // Звонки есть в чтении только у роли, которая читает лиды (и при включённой телефонии).
  if (phoneCalls && states.lead !== "ready") return invalid();
  // Нет чтения — нет числа: у закрытого роли вида (и выключенных звонков) число null, у читаемого — целое ≥ 0.
  for (const tab of REQUEST_TABS) {
    const count = counts[tab];
    const readable = states[TAB_KIND[tab]] === "ready" && (tab !== "phone_call" || phoneCalls);
    if (readable ? !Number.isSafeInteger(count) || (count as number) < 0 : count !== null) return invalid();
  }
  const latestAt = value.latestAt as string | null;
  const rows: RequestRow[] = value.rows.map((raw): RequestRow => {
    // Пустое имя (клиент назвал себя пробелами) не прячет всю очередь: экран назовёт такого клиента номером.
    if (!record(raw) || !uuid(raw.id) || !timestamp(raw.occurredAt) || !text(raw.personName, 500)
      || !REQUEST_KINDS.includes(raw.kind as RequestKind) || states[raw.kind as RequestKind] !== "ready"
      || (selection.source !== "all" && (requestLeadTab(raw.source) ?? raw.source) !== selection.source)
      || latestAt === null || raw.occurredAt > latestAt) return invalid();
    const base = { id: raw.id, occurredAt: raw.occurredAt, personName: raw.personName };
    if (raw.kind === "lead") {
      if (!keys(raw, "email,handedOff,id,kind,leadId,occurredAt,owner,personName,phone,source,take")
        || !isLeadSource(raw.source as string) || (raw.source === "phone_call" && !phoneCalls) || raw.leadId !== raw.id
        || (raw.email !== null && !text(raw.email, 320)) || (raw.phone !== null && !text(raw.phone, 100))
        || typeof raw.handedOff !== "boolean") return invalid();
      const owner = parseOwner(raw.owner);
      const take = parseTake(raw.take);
      // Взять можно только лид без ответственного и не переданный; «Ждут разбора» — только такие.
      if ((take && (owner || raw.handedOff)) || (selection.status === "waiting" && (owner || raw.handedOff))) return invalid();
      return {
        ...base, kind: "lead", source: raw.source as RequestRowLeadSource, leadId: raw.id, email: raw.email as string | null, phone: raw.phone as string | null,
        owner, handedOff: raw.handedOff, take,
      };
    }
    if (raw.kind === "application") {
      if (!keys(raw, "application,email,id,kind,leadId,occurredAt,personName,source") || raw.source !== "platform_application") return invalid();
      const application = decodeApplication(raw.application);
      if (application.id !== raw.id || application.email !== raw.email || application.canonicalLeadId !== raw.leadId
        || `${application.questionnaire.firstName} ${application.questionnaire.lastName}` !== raw.personName
        || Date.parse(application.submittedAt) !== Date.parse(raw.occurredAt)
        || (selection.status === "waiting" && application.status !== "pending")) return invalid();
      return { ...base, kind: "application", source: "platform_application", application, email: application.email, leadId: application.canonicalLeadId };
    }
    if (!keys(raw, "consultation,id,kind,occurredAt,personName,source") || raw.source !== "portal_consultation") return invalid();
    const consultation = decodeConsultation(raw.consultation);
    if (consultation.id !== raw.id || consultation.studentName !== raw.personName || Date.parse(consultation.requestedAt) !== Date.parse(raw.occurredAt)
      || (selection.status === "waiting" && consultation.status !== "requested")) return invalid();
    return { ...base, kind: "consultation", source: "portal_consultation", consultation };
  });
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && compare(position(rows[i - 1]), position(rows[i])) <= 0) return invalid();
    if (selection.cursor && (selection.cursor.direction === "next"
      ? compare(position(rows[i]), selection.cursor) >= 0 : compare(position(rows[i]), selection.cursor) <= 0)) return invalid();
  }
  if (new Set(rows.map((row) => `${row.kind}:${row.id}`)).size !== rows.length) return invalid();
  const tabs = selectedTabs(selection.source);
  for (const tab of tabs) {
    if (rows.filter((row) => requestRowTab(row) === tab).length > (counts[tab] ?? 0)) return invalid();
  }
  const knownCount = tabs.reduce((total, tab) => total + (counts[tab] ?? 0), 0);
  const offset = value.offset as number;
  const skipped = ((selection.page ?? 1) - 1) * selection.limit;
  // Страница номером: смещение то, что просили (или строк не осталось), строк — сколько осталось после него.
  if (!selection.cursor && (offset !== skipped || rows.length !== Math.min(Math.max(knownCount - skipped, 0), selection.limit))) return invalid();
  // Заявок источника не было вовсе — нет и строк ни в одном состоянии.
  if (latestAt === null && knownCount !== 0) return invalid();
  const nextCursor = value.nextCursor === null ? null : parseRequestCursor(value.nextCursor, selection);
  const previousCursor = value.previousCursor === null ? null : parseRequestCursor(value.previousCursor, selection);
  for (const [cursor, direction, boundary] of [[nextCursor, "next", rows.at(-1)], [previousCursor, "previous", rows[0]]] as const) {
    if (cursor && (cursor.direction !== direction || (boundary ? compare(cursor, position(boundary)) !== 0
      : !selection.cursor || compare(cursor, selection.cursor) !== 0 || cursor.direction === selection.cursor.direction))) return invalid();
  }
  return { rows, states, phoneCalls, counts, latestAt, nextCursor, previousCursor, offset };
}
