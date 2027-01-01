/**
 * «Сегодня» по людям (решение владельца 27.12.2026): сотрудник видит свою очередь, руководитель и администратор — очереди людей
 * отдела рядом. Правило одно (`todayReadOf`): из тех же прочитанных строк оно собирает и страницу самого сотрудника, и его строку
 * у руководителя, поэтому разойтись они не могут.
 *
 * Чистая логика без React и запросов. Какие строки вообще видны, решает сервер под сессией смотрящего; здесь они только
 * раскладываются по людям.
 */
import type { PipelineLead } from "../../components/staff/Pipeline.tsx";
import { shortPersonName } from "../../components/staff/queue/person-name.ts";
import type { PlatformAdmissionsTaskQueueRow } from "../platform-admissions-task-contract.ts";
import type { CaseChatThreadRow } from "../platform-case-chat-contract.ts";
import type { StaffParticipant, StaffTask } from "../platform-staff-task-contract.ts";
import type { StudentCaseQueueRow } from "../platform-student-case-queue-contract.ts";
import { dayInOrganizationTimezone } from "../platform-task-deadline.ts";
import { caseStageTitle, salesStageTitle } from "./stages.ts";
import { taskIsOpen } from "./task-queue.ts";
import { isCallbackTaskTitle } from "./telephony-dial.ts";
import type { WaitingChat } from "./today-inbox.ts";
import {
  TODAY_BANDS,
  TODAY_SECTIONS,
  TODAY_SECTION_TITLES,
  TODAY_SOURCE_BANDS,
  buildOwnTodayQueue,
  buildTodayQueue,
  todayBlindBands,
  todayChatItems,
  todayHandoffItems,
  todayInboxItems,
  todayLeadItems,
  todayRequestItems,
  todaySectionReads,
  todayStudentItems,
  todayTaskItems,
  type TodayBand,
  type TodayItem,
  type TodayLink,
  type TodayQueue,
  type TodayRoleSections,
  type TodaySection,
  type TodaySourceFailure,
  type TodaySourceRead,
} from "./today-queue.ts";

type Read = Readonly<{ state: "complete" | "partial"; all?: TodayLink }>;

/** Прочитанное из источника — до разбора по людям. */
export type TodayRows =
  | (Read & Readonly<{ source: "tasks"; staff: readonly StaffTask[]; cases: readonly PlatformAdmissionsTaskQueueRow[] }>)
  | (Read & Readonly<{ source: "students" | "handoffs"; students: readonly StudentCaseQueueRow[] }>)
  | (Read & Readonly<{ source: "leads"; leads: readonly PipelineLead[] }>)
  | (Read & Readonly<{ source: "requests"; leads: readonly PipelineLead[]; requestsPage: boolean; callsTab: boolean }>)
  | (Read & Readonly<{ source: "chats"; threads: readonly CaseChatThreadRow[] }>)
  | (Read & Readonly<{ source: "inbox"; chats: readonly WaitingChat[] }>)
  | TodaySourceFailure;
type ReadRows = Exclude<TodayRows, TodaySourceFailure>;

/** Чьи строки: смотрящего, его сотрудника или ничьи — заявки без ответственного и дела без куратора. */
export type TodayWhose = Readonly<{ kind: "own" | "member"; membershipId: string }> | Readonly<{ kind: "none" }>;

/** Куратор каждого прочитанного дела; `complete` — прочитаны все дела этого вида. */
export type TodayCaseCurators = Readonly<{ byCase: ReadonlyMap<string, string | null>; complete: boolean }>;

export type TodayRowsContext = Readonly<{
  now: Date;
  /** Назначает ответственных: у заявок без ответственного есть «Назначить». */
  assign: boolean;
  /** Отделы, которые смотрящий видит по людям. */
  team: TodayRoleSections;
  /** Переписка куратора не называет: чья она, видно только по делу. */
  curators: TodayCaseCurators;
  /** Лиды, уже стоящие строкой «Новая заявка»: их чат второй строкой не нужен. */
  requestLeads: ReadonlySet<string>;
  /** С какого момента клиент лида ждёт ответа в чате: по нему заявка называет тот же срок, что «Сообщения». */
  chatSince: ReadonlyMap<string, string>;
}>;

function isRead(rows: TodayRows): rows is ReadRows {
  return rows.state === "complete" || rows.state === "partial";
}

export function todayCaseCurators(rows: TodayRows | null | undefined): TodayCaseCurators {
  if (!rows || !isRead(rows) || rows.source !== "students") return Object.freeze({ byCase: new Map(), complete: false });
  return Object.freeze({
    byCase: new Map(rows.students.map((row) => [row.studentCaseId, row.currentCuratorMembershipId])),
    complete: rows.state === "complete",
  });
}

/** Лиды строк «Новая заявка» и «Лид без ответственного» (звонки — другое действие, их чат остаётся). */
export function todayRequestLeads(rows: TodayRows | null | undefined): ReadonlySet<string> {
  if (!rows || !isRead(rows) || rows.source !== "requests") return new Set();
  return new Set(todayRequestItems(rows.leads).filter((item) => item.band === "waiting").map((item) => item.key.slice("lead:".length)));
}

/** По лиду продаж — с какого момента ждёт его чат; чатов два (WhatsApp и Instagram) — с самого раннего. */
export function todayChatSince(rows: TodayRows | null | undefined): ReadonlyMap<string, string> {
  const since = new Map<string, string>();
  if (!rows || !isRead(rows) || rows.source !== "inbox") return since;
  for (const { section, leadId, waitingSince } of rows.chats) {
    if (section !== "sales" || leadId === null) continue;
    const known = since.get(leadId);
    if (known === undefined || Date.parse(waitingSince) < Date.parse(known)) since.set(leadId, waitingSince);
  }
  return since;
}

/** Этап каждого прочитанного клиента по id его лида или дела: задача и переписка сами этапа не несут. */
export function todayStages(rows: readonly TodayRows[]): ReadonlyMap<string, string> {
  const stages = new Map<string, string>();
  const add = (id: string, stage: string | null) => { if (stage) stages.set(id, stage); };
  for (const read of rows) {
    if (!isRead(read)) continue;
    if (read.source === "leads" || read.source === "requests") {
      for (const { id, stageKey, workflow } of read.leads) if (stageKey !== "new" || workflow.currentOwnerMembershipId) add(id, salesStageTitle(stageKey));
    } else if (read.source === "students" || read.source === "handoffs") {
      for (const row of read.students) add(row.studentCaseId, caseStageTitle(row));
    }
  }
  return stages;
}

/**
 * Чья переписка. Дела нет среди прочитанных: у того, чьи «Мои» прочитаны целиком, это студент другого куратора; иначе куратор
 * неизвестен, и переписка остаётся у смотрящего — потерять её хуже, чем показать лишнюю. У дела без куратора ответить некому,
 * поэтому она тоже у смотрящего.
 */
function ownsChat(studentCaseId: string, whose: TodayWhose, { curators, team }: TodayRowsContext): boolean {
  const curator = curators.byCase.get(studentCaseId);
  if (curator === undefined) return whose.kind === "own" && (team.admissions || !curators.complete);
  return curator === null ? whose.kind === "own" : whose.kind !== "none" && curator === whose.membershipId;
}

/**
 * Чей чат без ответа: того, кто отвечает за клиента. Ничей стоит строкой отдела у того, кто отдел видит, иначе в своём списке —
 * чтобы на него ответили; чат без лида в свой список не идёт (это старые переписки, не новые обращения).
 */
function ownsWaitingChat(chat: WaitingChat, whose: TodayWhose, { team }: TodayRowsContext): boolean {
  if (chat.ownerMembershipId !== null) return whose.kind !== "none" && chat.ownerMembershipId === whose.membershipId;
  if (chat.section === "sales" ? team.sales : team.admissions) return whose.kind === "none";
  return whose.kind === "own" && (chat.section === "admissions" || chat.leadId !== null);
}

function itemsOf(rows: ReadRows, whose: TodayWhose, context: TodayRowsContext): readonly TodayItem[] {
  const today = dayInOrganizationTimezone(context.now);
  const none = whose.kind === "none";
  const curator = whose.kind === "member" ? whose.membershipId : null;
  switch (rows.source) {
    case "tasks":
      return none ? [] : todayTaskItems({ staff: rows.staff, cases: rows.cases, actorMembershipId: whose.membershipId, now: context.now });
    case "students":
      return none ? [] : todayStudentItems(rows.students, today, curator);
    case "handoffs":
      return none
        ? todayHandoffItems(rows.students.filter((row) => row.attentionFlags.includes("needs_curator")), { coverage: true })
        : todayHandoffItems(rows.students, { coverage: false, curator });
    case "leads":
      return none ? [] : todayLeadItems(rows.leads.filter((lead) => lead.workflow.currentOwnerMembershipId === whose.membershipId), today);
    case "requests":
      // Заявки без ответственного: строкой отдела у того, кто его видит, иначе — в своём списке, как раньше.
      return whose.kind === (context.team.sales ? "none" : "own")
        ? todayRequestItems(rows.leads, { requestsPage: rows.requestsPage, callsTab: rows.callsTab, assign: context.assign, chatSince: context.chatSince }) : [];
    case "chats":
      return todayChatItems(rows.threads.filter((thread) => ownsChat(thread.studentCaseId, whose, context)));
    case "inbox":
      return todayInboxItems(rows.chats.filter((chat) => ownsWaitingChat(chat, whose, context)
        && !(chat.section === "sales" && chat.leadId !== null && context.requestLeads.has(chat.leadId))), { assign: context.assign });
  }
}

/** Строки одного человека из прочитанного источника. Данные не сходятся (повтор задачи) — источник отказывает целиком. */
export function todayReadOf(rows: TodayRows, whose: TodayWhose, context: TodayRowsContext): TodaySourceRead {
  if (!isRead(rows)) return rows;
  try {
    return { source: rows.source, state: rows.state, items: itemsOf(rows, whose, context), ...(rows.all ? { all: rows.all } : {}) };
  } catch {
    return { source: rows.source, state: "error" };
  }
}

// --- Списки ----------------------------------------------------------------

/**
 * Один список «Сегодня»: чей он, числа групп и строки по срочности. У сотрудника список один — свой; страница руководителя — такие же
 * списки его людей рядом.
 */
export type TodayList = Readonly<{
  /** Ключ в адресе (`who`): `own`, `<раздел>-<id участника>` или `<раздел>-none`. */
  key: string;
  /** Коротко («Нурай О.») и полностью — для подсказки. */
  label: string;
  name: string;
  /** Число каждой группы; null — прочитано не целиком. */
  counts: Readonly<Record<TodayBand, number | null>>;
  /** Строки по порядку групп; в списках отдела — первые `TODAY_TEAM_ROWS` каждой группы. */
  rows: readonly TodayItem[];
  /** Ничьи строки: где они все, вместе с непоказанными; null — у строк есть ответственный. */
  unassigned: string | null;
}>;

/**
 * Сколько строк группы страница берёт у каждого списка отдела: дальше первых ждущих руководителю нужны числа, а не строки.
 * Чаты без ответа берутся все: владелец 28.12.2026 — «всее должны быть там».
 */
export const TODAY_TEAM_ROWS = 30;

export type TodayDepartment = Readonly<{
  section: TodaySection;
  title: string;
  /** Люди по алфавиту, последним — ничьё. */
  lists: readonly TodayList[];
}>;

function listOf(who: Omit<TodayList, "counts" | "rows">, queue: TodayQueue, reads: readonly TodaySourceRead[], limit = Number.POSITIVE_INFINITY): TodayList {
  const blind = todayBlindBands(reads);
  const count = (band: TodayBand) => {
    const view = queue.bands.find((entry) => entry.band === band);
    return view ? view.count : blind.has(band) ? null : 0;
  };
  return Object.freeze({
    ...who,
    counts: Object.fromEntries(TODAY_BANDS.map((band) => [band, count(band)])) as Record<TodayBand, number | null>,
    rows: queue.bands.flatMap((view) => view.items.filter((item, index) => index < limit || item.source === "inbox")),
  });
}

const NO_NAME = "Без имени";
const UNASSIGNED: Readonly<Record<Exclude<TodaySection, "work">, Readonly<{ label: string; href: string }>>> = {
  sales: { label: "Без ответственного", href: "/pipeline?assignment=unassigned" },
  admissions: { label: "Без куратора", href: "/profile?view=needs_curator" },
};

/** Сотрудник отдела: кому назначают лиды, кому — студентов. */
export type TodayTeammate = Readonly<{ membershipId: string; displayName: string; team: TodayRoleSections }>;

/** Кто работает в отделах: те, кому можно назначить лид или дело. Администратор может всё, но сотрудник отдела от этого не он. */
export function todayTeammates(everyone: readonly StaffParticipant[], sellers: ReadonlySet<string>, curators: ReadonlySet<string>): readonly TodayTeammate[] {
  return everyone
    .filter(({ membershipId, role }) => role !== "admin" && (sellers.has(membershipId) || curators.has(membershipId)))
    .map(({ membershipId, displayName }) => ({ membershipId, displayName, team: { sales: sellers.has(membershipId), admissions: curators.has(membershipId) } }));
}

type Member = Readonly<{ name: string | null; team: TodayRoleSections | null; leads: boolean; calls: boolean; students: boolean; studentTasks: boolean }>;

/** Люди отдела и кто что ведёт. Кого в списке отдела нет (список не прочитан, человек перешёл), виден по своим строкам. */
function teamMembers(rows: readonly TodayRows[], teammates: readonly TodayTeammate[]): ReadonlyMap<string, Member> {
  const members = new Map<string, Member>();
  const add = (id: string | null, name: string | null, work: Partial<Member>) => {
    if (id === null) return;
    const known = members.get(id) ?? { name: null, team: null, leads: false, calls: false, students: false, studentTasks: false };
    members.set(id, { ...known, ...work, name: known.name ?? name });
  };
  for (const { membershipId, displayName, team } of teammates) add(membershipId, displayName, { team });
  for (const read of rows) {
    if (!isRead(read)) continue;
    if (read.source === "leads") {
      for (const { stageKey, workflow } of read.leads) if (stageKey !== "handed_off") add(workflow.currentOwnerMembershipId, workflow.currentOwnerDisplayName, { leads: true });
    } else if (read.source === "students") {
      for (const row of read.students) add(row.currentCuratorMembershipId, row.currentCuratorDisplayName, { students: true });
    } else if (read.source === "inbox") {
      for (const chat of read.chats) add(chat.ownerMembershipId, chat.ownerName, chat.section === "sales" ? { leads: true } : { students: true });
    } else if (read.source === "tasks") {
      for (const task of read.staff) add(task.assigneeMembershipId, task.assigneeDisplayName, isCallbackTaskTitle(task.title) ? { calls: true } : {});
      for (const task of read.cases) if (taskIsOpen(task.status)) add(task.assigneeMembershipId, task.assigneeDisplayName, { studentTasks: true });
    }
  }
  return members;
}

/**
 * Отделы смотрящего: по списку на человека (по алфавиту, без рейтинга) и последним — ничьё. Сотрудник отдела стоит в нём и тогда,
 * когда дел у него нет; остальные — только когда есть что показать. Видящему оба отдела — ещё «Рабочие задачи» тех, кто ни лидов, ни
 * студентов не ведёт. Самого смотрящего здесь нет: его строки — «Мой список».
 */
export function buildTodayTeam(rows: readonly TodayRows[], viewerId: string, context: TodayRowsContext, teammates: readonly TodayTeammate[] = []): readonly TodayDepartment[] {
  const { team, now } = context;
  if (!team.sales && !team.admissions) return Object.freeze([]);
  const both = team.sales && team.admissions;
  const people = [...teamMembers(rows, teammates)]
    .filter(([id]) => id !== viewerId)
    .map(([id, member]) => {
      // Списка отдела нет, а отдел один — его сотрудник каждый, чью работу отдал сервер: лишнее имя лучше пропавших задач.
      const role = member.team ?? (both || teammates.length ? { sales: team.sales && (member.leads || member.calls), admissions: team.admissions && (member.students || member.studentTasks) } : team);
      return { id, member, role, name: member.name ?? NO_NAME, reads: rows.map((read) => todayReadOf(read, { kind: "member", membershipId: id }, context)) };
    })
    .filter(({ role }) => both || role.sales || role.admissions)
    .sort((left, right) => left.name.localeCompare(right.name, "ru") || (left.id < right.id ? -1 : 1));
  // Ничьими бывают только заявки, дела и чаты: недочитанные задачи или переписки их чисел не скрывают.
  const nobody = rows.filter(({ source }) => source === "requests" || source === "handoffs" || source === "inbox")
    .map((read) => todayReadOf(read, { kind: "none" }, context));
  const list = (who: Omit<TodayList, "counts" | "rows">, reads: readonly TodaySourceRead[]) => listOf(who, buildTodayQueue(reads, now), reads, TODAY_TEAM_ROWS);

  return Object.freeze(TODAY_SECTIONS.flatMap((section): TodayDepartment[] => {
    if (section === "work" ? !both : !team[section]) return [];
    const lists = people.flatMap(({ id, member, role, name, reads }): TodayList[] => {
      const short = shortPersonName(name);
      // Двое с одним коротким именем стоят полными: иначе их не различить.
      const label = name === NO_NAME || people.some((other) => other.id !== id && shortPersonName(other.name) === short) ? name : short;
      const person = list({ key: `${section}-${id}`, label, name, unassigned: null }, todaySectionReads(reads, section, role));
      const belongs = section !== "work" && (member.team?.[section] || (section === "sales" ? member.leads : member.students));
      return belongs || person.rows.length ? [person] : [];
    });
    if (section !== "work") {
      const { label, href } = UNASSIGNED[section];
      const waiting = list({ key: `${section}-none`, label, name: label, unassigned: href }, todaySectionReads(nobody, section, team));
      if (waiting.rows.length) lists.push(waiting);
    }
    return lists.length ? [Object.freeze({ section, title: TODAY_SECTION_TITLES[section], lists: Object.freeze(lists) })] : [];
  }));
}

// --- Страница ---------------------------------------------------------------

export type TodayBoard = Readonly<{
  /** Отделы по людям; пусто — смотрящий видит только своё. */
  departments: readonly TodayDepartment[];
  own: TodayList;
  /** Какие группы у смотрящего бывают: у куратора нет «Звонков», у продажника — «Ждут», пока ему некого ждать. */
  bands: readonly TodayBand[];
  /** Чем занят сам смотрящий: по нему названа первая колонка его списка. */
  home: TodaySection;
}>;

/** Этап клиента у строки, которая сама его не знает: задача по студенту и переписка находят его по делу, чат — по делу или лиду. */
function withStages(list: TodayList, stages: ReadonlyMap<string, string>): TodayList {
  const caseOf = (item: TodayItem) => item.task?.studentCaseId ?? (item.source === "chats" ? item.key.slice("chat:".length) : item.stageRef ?? null);
  return { ...list, rows: list.rows.map((item) => {
    const stage = item.stage ?? stages.get(caseOf(item) ?? "");
    return stage ? { ...item, stage } : item;
  }) };
}

/** Страница из прочитанного: своя очередь (предупреждения, пустой день) и списки — свой и, у руководителя, его людей. */
export function buildTodayBoard(
  { access: { role, team }, reads, team: blocks, stages }: Readonly<{
    access: Readonly<{ role: TodayRoleSections; team: TodayRoleSections }>;
    reads: readonly TodaySourceRead[];
    team: readonly TodayDepartment[];
    stages: ReadonlyMap<string, string>;
  }>, now: Date,
): Readonly<{ queue: TodayQueue; board: TodayBoard }> {
  const queue = buildOwnTodayQueue(reads, now, role);
  const own = withStages(listOf({ key: "own", label: "Вы", name: "Мой список", unassigned: null }, queue, reads), stages);
  const departments = blocks.map((department) => ({ ...department, lists: department.lists.map((list) => withStages(list, stages)) }));
  const lists = [...departments.flatMap((department) => department.lists), own];
  const usual = (band: TodayBand) => band === "calls" ? role.sales || team.sales
    : (band === "waiting" && team.sales) || reads.some(({ source }) => source !== "requests" && TODAY_SOURCE_BANDS[source].includes(band));
  // Непрочитанные задачи — ещё не звонки: у того, кому звонить не положено, неизвестного числа «Звонков» нет.
  const bands = TODAY_BANDS.filter((band) => usual(band) || lists.some(({ counts, rows }) => (band === "calls" ? rows.some((row) => row.band === band) : counts[band] !== 0)));
  return Object.freeze({ queue, board: Object.freeze({ departments, own, bands, home: role.sales ? "sales" : role.admissions ? "admissions" : "work" }) });
}
