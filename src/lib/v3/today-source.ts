import "server-only";

import type { PipelineLead } from "../../components/staff/Pipeline.tsx";
import { dayInOrganizationTimezone } from "../platform-task-deadline.ts";
import { isStaffPreview, staffCanAccessRoute, staffHasPermission, staffPresentationCan } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth";
import type { PlatformAdmissionsTaskQueueCursor, PlatformAdmissionsTaskQueueRow } from "../platform-admissions-task-contract.ts";
import type { CaseChatThreadRow } from "../platform-case-chat-contract.ts";
import type { StaffTask } from "../platform-staff-task-contract.ts";
import type { StudentCaseQueuePage, StudentCaseQueueRequest } from "../platform-student-case-queue-contract.ts";
import { shiftDay } from "../../components/staff/calendar/types.ts";
import { CASE_QUEUE_PAGE_SIZE, taskQueueAccess } from "./staff-task-source.ts";
import type { WaitingChats } from "./today-inbox.ts";
import { TODAY_HORIZON_DAYS, type TodayLink, type TodayRoleSections, type TodaySource, type TodaySourceRead } from "./today-queue.ts";
import { buildTodayTeam, todayCaseCurators, todayChatSince, todayReadOf, todayRequestLeads, todayStages, todayTeammates, type TodayDepartment, type TodayRows, type TodayRowsContext, type TodayTeammate } from "./today-team.ts";

/**
 * Чтения «Сегодня» — только существующие: те же функции и параметры, что у
 * «Задач», «Студентов» (241/242), доски продаж и «Сообщений», плюс все чаты
 * без ответа одним чтением (486). Каждый
 * источник читается независимо: ошибка одного не прячет остальные. Права —
 * подсказка интерфейса; строки отбирает сервер.
 */

/** Сервер отказал в чтении (не сбой): источник не относится к роли, «Повторить» не поможет. */
export class TodaySourceDenied extends Error {
  constructor() {
    super("Today source is not readable for this role.");
    this.name = "TodaySourceDenied";
  }
}

export type TodayReaders = Readonly<{
  /** Every page of the staff task list in one read (migration 372); `complete` — the list ended within `maxPages`. */
  listStaffTaskPages: (actor: ActivePlatformActor, options: Readonly<{ view: "mine" | "all"; status: "active"; maxPages: number }>) =>
    Promise<Readonly<{ rows: readonly StaffTask[]; complete: boolean }>>;
  listCaseTasks: (actor: ActivePlatformActor, options: Readonly<{ pageSize: number; cursor: PlatformAdmissionsTaskQueueCursor | null; dueTo: string }>) =>
    Promise<Readonly<{ rows: readonly PlatformAdmissionsTaskQueueRow[]; nextCursor: PlatformAdmissionsTaskQueueCursor | null }>>;
  /** Отказ сервера — `TodaySourceDenied`. */
  readStudentCaseQueue: (actor: ActivePlatformActor, request: StudentCaseQueueRequest) => Promise<StudentCaseQueuePage>;
  readLeads: (actor: ActivePlatformActor, assignment: "mine" | "unassigned" | "all") => Promise<Readonly<{ leads: readonly PipelineLead[]; truncated: boolean }>>;
  /** Отказ сервера — `TodaySourceDenied`. */
  readChats: (actor: ActivePlatformActor) => Promise<Readonly<{ rows: readonly CaseChatThreadRow[]; truncated: boolean }>>;
  /** Все чаты WhatsApp и Instagram без ответа (486). Отказ сервера — `TodaySourceDenied`. */
  readWaitingChats: (actor: ActivePlatformActor) => Promise<WaitingChats>;
  /** Сотрудники отделов, которые видит смотрящий. */
  readTeammates: (actor: ActivePlatformActor, team: TodayRoleSections) => Promise<readonly TodayTeammate[]>;
}>;

/** Одно чтение 241/242 на вид: 100 дел по сроку, как самая длинная страница очереди. */
export const TODAY_STUDENT_PAGE_SIZE = 100;
/**
 * Рабочие задачи — 10 страниц по 50 одним чтением (его предел, 372), задачи по студентам — 10 страниц по 100 (вместе с завершёнными).
 * Пределы у своих и у отдела одни: у сотрудника те же числа, что видит у него руководитель. Студенты отдела — 5 страниц по 100.
 */
export const TODAY_TEAM_READ_PAGES = Object.freeze({ staff: 10, cases: 10, students: 5 });

/** Где смотреть всё, когда прочитан отдел, а не своё. */
const TEAM_ALL = {
  tasks: { label: "Все задачи", href: "/tasks?view=all" },
  students: { label: "Все в работе", href: "/profile?view=active" },
  leads: { label: "Все лиды", href: "/pipeline?assignment=all" },
} as const satisfies Partial<Record<TodaySource, TodayLink>>;
/** «Заявки» с 28.12.2026 открывает только администратор: у остальных строки и «все» ведут на воронку. */
const REQUESTS_ALL: TodayLink = { label: "Все заявки", href: "/requests" };

async function productionReaders(): Promise<TodayReaders> {
  const [staff, workspace, queue, pipeline, chat, portal, inbox] = await Promise.all([
    import("../server/platform-staff-task-repository.ts"),
    import("../platform-admissions-workspace.ts"),
    import("../platform-student-case-queue.ts"),
    import("./pipeline-source.ts"),
    import("./case-chat-source.ts"),
    import("../server/student-portal-curator-options.ts"),
    import("./today-inbox-source.ts"),
  ]);
  return {
    listStaffTaskPages: (actor, options) => staff.listStaffTaskPages(actor, options),
    listCaseTasks: (actor, options) => workspace.listPlatformAdmissionsTaskQueue(actor, options),
    readStudentCaseQueue: async (actor, request) => {
      try {
        return await queue.readStudentCaseQueue(actor, request);
      } catch (error) {
        if (error instanceof queue.StudentCaseQueueForbiddenError) throw new TodaySourceDenied();
        throw error;
      }
    },
    readLeads: (actor, assignment) => pipeline.readPipelineLeads(actor, {
      query: null, stage: "all", due: "all", assignment, ownerMembershipId: null,
    }),
    readChats: async (actor) => {
      try {
        return await chat.readStaffCaseChatThreads(actor, null, "needs_reply");
      } catch (error) {
        if (error instanceof chat.CaseChatReadError && error.status === "forbidden") throw new TodaySourceDenied();
        throw error;
      }
    },
    readWaitingChats: async (actor) => {
      const chats = await inbox.readWaitingChats(actor);
      if (chats === "denied") throw new TodaySourceDenied();
      return chats;
    },
    readTeammates: async (actor, team) => {
      const [everyone, sellers, curators] = await Promise.all([
        staff.listStaffParticipants(actor),
        team.sales ? pipeline.readPipelineOwnerOptions(actor).then((page) => page.rows) : [],
        team.admissions ? portal.listStudentPortalActiveCurators(actor) : [],
      ]);
      return todayTeammates(everyone, new Set(sellers.map((person) => person.membershipId)), new Set(curators.map((person) => person.membershipId)));
    },
  };
}

export type TodayAccess = Readonly<{
  /** Источники роли в порядке очереди. */
  sources: readonly TodaySource[];
  /** Назначает и замещает кураторов: видит «нужен куратор». */
  coverage: boolean;
  /** Просмотр роли: лиды не читаются (их проекция отказывает просмотру). */
  preview: boolean;
  /**
   * Какие отделы ведёт смотрящий: продажи (лиды и заявки) и сопровождение студентов. По ним «Сегодня» собирается по
   * роли: куратор без продаж не видит продаж; оба раздела отдельно видит только Admin (в том числе владелец): у Admissions Manager без прав продаж один раздел.
   */
  role: TodayRoleSections;
  /**
   * Чьи отделы смотрящий видит по людям (27.12.2026). Продажи — тот, кому открыт отчёт звонков по всем
   * (`telephony.report.read.all`, миграция 291: «менеджер — свои, руководитель — все»): роль «Sales Manager» носят и обычные
   * продажники, по ней руководителя не узнать. ОЗО — тот, кто назначает кураторов. Администратор — оба. Просмотр роли — ни одного.
   * Это расстановка страницы, а не право: чужие строки отдаёт или не отдаёт сервер.
   */
  team: TodayRoleSections;
  /** Может назначать ответственных (`lead.sales.owner.assign`): у заявок без ответственного есть «Назначить». */
  assign: boolean;
}>;

/**
 * Ведёт продажи: двигает свои лиды или назначает ответственных. Одного
 * `lead.read` мало: шаблон Admissions (миграция 173) несёт его, чтобы видеть
 * лид дела, но лидов у сопровождения нет. Просмотр роли — по `sales.write`
 * роли.
 */
function worksSales(actor: ActivePlatformActor): boolean {
  if (isStaffPreview(actor)) return staffPresentationCan(actor, "sales.write");
  return staffPresentationCan(actor, "sales.read")
    && (staffHasPermission(actor, "lead.sales.workflow.manage") || staffHasPermission(actor, "lead.sales.owner.assign"));
}

/**
 * Какие источники относятся к смотрящему — по тем же правилам, что меню и
 * страницы: задачи — как у «Задач» (`taskQueueAccess`), студенты — как у
 * очереди «Студентов» (поступление и полное чтение дел), лиды и заявки —
 * тем, кто ведёт продажи, переписки — «Сообщения» (поступление), чаты без
 * ответа — тем, кто ведёт продажи или студентов и открывает «Сообщения».
 */
export function todayAccess(actor: ActivePlatformActor): TodayAccess {
  const tasks = taskQueueAccess(actor);
  const preview = isStaffPreview(actor);
  const admissions = staffPresentationCan(actor, "admissions.read");
  const students = admissions && staffHasPermission(actor, "case.read.full");
  const sales = worksSales(actor);
  const coverage = !preview && staffHasPermission(actor, "case.curator.assign");
  const sources: TodaySource[] = [];
  if (tasks.canReadStaffTasks || tasks.canReadCaseTasks) sources.push("tasks");
  if (students) sources.push("students", "handoffs");
  if (sales) sources.push("leads", "requests");
  if (admissions) sources.push("chats");
  // Чаты без ответа — тем, кто ведёт продажи или студентов и открывает «Сообщения»; при просмотре роли они не читаются.
  if ((sales || students) && staffCanAccessRoute(actor, "/inbox")) sources.push("inbox");
  return Object.freeze({
    sources: Object.freeze(sources),
    coverage,
    preview,
    role: Object.freeze({ sales, admissions: students }),
    team: Object.freeze({
      sales: !preview && sales && staffHasPermission(actor, "telephony.report.read.all"),
      admissions: coverage && students,
    }),
    assign: !preview && sales && staffHasPermission(actor, "lead.sales.owner.assign"),
  });
}

export type TodayLinks = Readonly<{
  /** Главное действие пустого дня; null — у роли его нет. */
  mainAction: TodayLink | null;
}>;

/**
 * Главное действие пустого дня по источникам роли, а не по одному `lead.read`. Воронки открываются из
 * бокового меню: в шапке «Сегодня» их нет (решение владельца 30.10.2026).
 */
export function todayLinks(actor: ActivePlatformActor, access: TodayAccess, options: Readonly<{ canReadReport: boolean }>): TodayLinks {
  const sales = access.sources.includes("leads") && staffCanAccessRoute(actor, "/pipeline");
  const mainAction: TodayLink | null = sales ? { label: "Открыть воронку продаж", href: "/pipeline" }
    : access.sources.includes("students") ? { label: "Открыть студентов", href: "/profile" }
    : access.sources.includes("tasks") ? { label: "Все задачи", href: "/tasks" }
    : options.canReadReport ? { label: "Открыть отчёт продаж", href: "/finance?tab=sales" }
    : null;
  return Object.freeze({ mainAction });
}

type Pages<Row> = Readonly<{ rows: readonly Row[]; complete: boolean }>;

/** Страницы по курсору до конца или до предела; упёрлось — чтение неполное. */
async function readPages<Row, Cursor>(
  limit: number,
  page: (cursor: Cursor | null) => Promise<Readonly<{ rows: readonly Row[]; nextCursor: Cursor | null }>>,
): Promise<Pages<Row>> {
  const rows: Row[] = [];
  let cursor: Cursor | null = null;
  for (let index = 0; index < limit; index += 1) {
    const result = await page(cursor);
    rows.push(...result.rows);
    cursor = result.nextCursor;
    if (!cursor) return { rows, complete: true };
  }
  return { rows, complete: false };
}

/** Одно чтение на два источника: второй ждёт тот же ответ, а не спрашивает базу снова. */
function once<T>(read: () => Promise<T>): () => Promise<T> {
  let answer: Promise<T> | null = null;
  return () => (answer ??= read());
}

/** Список людей — не источник строк: не прочитался — сотрудники видны по своим лидам, студентам и задачам. */
async function teammatesOf(actor: ActivePlatformActor, readers: TodayReaders, team: TodayRoleSections): Promise<readonly TodayTeammate[]> {
  try {
    return await readers.readTeammates(actor, team);
  } catch {
    return [];
  }
}

async function settle(source: TodaySource, read: () => Promise<TodayRows>): Promise<TodayRows> {
  try {
    return await read();
  } catch (error) {
    return { source, state: error instanceof TodaySourceDenied ? "denied" : "error" };
  }
}

export type TodayRead = Readonly<{
  access: TodayAccess;
  /** Своё — у каждого, в том числе у руководителя. */
  reads: readonly TodaySourceRead[];
  /** Отделы по людям — у тех, кто их видит (`access.team`); иначе пусто. */
  team: readonly TodayDepartment[];
  /** Этап прочитанных клиентов по id лида или дела. */
  stages: ReadonlyMap<string, string>;
}>;

/**
 * Все чтения «Сегодня» параллельно. Задачи — те же, что у «Задач» вида
 * «Мои»: рабочие (`staff_task_list`, 10 страниц по 50 одним чтением, миграция 372) и по студентам
 * (`staff_case_task_queue`, до 10 страниц по 100 со сроком до сегодня + 14
 * дней). Студенты — одна страница вида «Мои» и одна «Требуют действия»
 * (241/242). Лиды и заявки — чтение доски продаж с `assignment=mine` и
 * `unassigned`; переписки — очередь «Нужен ответ» «Сообщений»; чаты без ответа
 * — все сразу (486), они делятся по людям вместе с остальным.
 *
 * У того, кто видит отдел по людям (`access.team`), те же чтения шире: рабочие задачи и студенты — «все», лиды — одно чтение
 * доски вместо двух; и список самих сотрудников — чтобы у каждого была вкладка. Разбор по людям — `today-team.ts`, один для своего
 * списка и для строк сотрудников.
 */
export async function readTodayQueue(
  actor: ActivePlatformActor,
  options: Readonly<{
    now: Date;
    readers?: TodayReaders;
    /**
     * Заведомо ли читается вкладка «Звонки» в «Заявках»: страница отвечает «да», только когда этому сотруднику открыт
     * набор (интерфейс телефонии включён, есть право звонить, нет паузы) — это часть случаев, когда вкладка видна. Тогда звонок
     * с неизвестного номера открывает её, а не карточку лида. Чтение начато страницей заранее, не отказывает; по умолчанию — нет.
     */
    callsTab?: Promise<boolean>;
    /**
     * Зовётся, как только прочитан КАЖДЫЙ источник, не дожидаясь остальных: страница начинает чтение лидов задач-перезвонов
     * сразу после источника задач, а не после всей очереди. Не отказывает чтению: сбой обработчика гасится.
     */
    onSourceRead?: (read: TodaySourceRead) => void;
  }>,
): Promise<TodayRead> {
  const access = todayAccess(actor);
  const readers = options.readers ?? await productionReaders();
  const today = dayInOrganizationTimezone(options.now);
  const taskAccess = taskQueueAccess(actor);
  const { team } = access;
  const wide = team.sales || team.admissions;
  const teammates = wide ? teammatesOf(actor, readers, team) : null;
  const teamLeads = once(() => readers.readLeads(actor, "all"));
  const teamStudents = once(() => readPages(TODAY_TEAM_READ_PAGES.students, (cursor: string | null) =>
    readers.readStudentCaseQueue(actor, { view: "active", sort: "due", pageSize: TODAY_STUDENT_PAGE_SIZE, cursor })));

  const readRows = (source: TodaySource) => settle(source, async (): Promise<TodayRows> => {
    switch (source) {
      case "tasks": {
        const [staff, cases] = await Promise.all([
          taskAccess.canReadStaffTasks
            ? readers.listStaffTaskPages(actor, { view: wide ? "all" : "mine", status: "active", maxPages: TODAY_TEAM_READ_PAGES.staff })
            : Promise.resolve({ rows: [], complete: true }),
          taskAccess.canReadCaseTasks
            ? readPages(TODAY_TEAM_READ_PAGES.cases, (cursor: PlatformAdmissionsTaskQueueCursor | null) =>
              readers.listCaseTasks(actor, { pageSize: CASE_QUEUE_PAGE_SIZE, cursor, dueTo: shiftDay(today, TODAY_HORIZON_DAYS) }))
            : Promise.resolve({ rows: [], complete: true }),
        ]);
        return { source, state: staff.complete && cases.complete ? "complete" : "partial", staff: staff.rows, cases: cases.rows, ...(wide ? { all: TEAM_ALL.tasks } : {}) };
      }
      case "students": {
        if (team.admissions) {
          const active = await teamStudents();
          return { source, state: active.complete ? "complete" : "partial", students: active.rows, all: TEAM_ALL.students };
        }
        const page = await readers.readStudentCaseQueue(actor, { view: "mine", sort: "due", pageSize: TODAY_STUDENT_PAGE_SIZE });
        return { source, state: page.nextCursor ? "partial" : "complete", students: page.rows };
      }
      case "handoffs": {
        if (team.admissions) {
          // «Ждёт принятия» уже отмечено у дел в работе; отдельно читаются только дела без куратора.
          const [active, uncurated] = await Promise.all([
            teamStudents(),
            readPages(TODAY_TEAM_READ_PAGES.students, (cursor: string | null) =>
              readers.readStudentCaseQueue(actor, { view: "needs_curator", sort: "due", pageSize: TODAY_STUDENT_PAGE_SIZE, cursor })),
          ]);
          return { source, state: active.complete && uncurated.complete ? "complete" : "partial", students: [...active.rows, ...uncurated.rows] };
        }
        const page = await readers.readStudentCaseQueue(actor, { view: "needs_action", sort: "due", pageSize: TODAY_STUDENT_PAGE_SIZE });
        return { source, state: page.nextCursor ? "partial" : "complete", students: page.rows };
      }
      case "leads":
      case "requests": {
        // Проекция передач отказывает просмотру роли: лиды он не видит, это не сбой.
        if (access.preview) return { source, state: "preview" };
        const [board, callsTab] = await Promise.all([
          team.sales ? teamLeads() : readers.readLeads(actor, source === "leads" ? "mine" : "unassigned"),
          source === "requests" && options.callsTab ? options.callsTab.catch(() => false) : Promise.resolve(false),
        ]);
        const state = board.truncated ? "partial" : "complete";
        const requestsPage = staffCanAccessRoute(actor, "/requests");
        return source === "requests" ? { source, state, leads: board.leads, requestsPage, callsTab, ...(requestsPage ? { all: REQUESTS_ALL } : {}) }
          : { source, state, leads: board.leads, ...(team.sales ? { all: TEAM_ALL.leads } : {}) };
      }
      case "chats": {
        const threads = await readers.readChats(actor);
        return { source, state: threads.truncated ? "partial" : "complete", threads: threads.rows };
      }
      case "inbox": {
        // Чтение идёт под настоящей сессией: при просмотре роли оно отдало бы чаты администратора, а не роли.
        if (access.preview) return { source, state: "preview" };
        const waiting = await readers.readWaitingChats(actor);
        return { source, state: waiting.truncated ? "partial" : "complete", chats: waiting.rows };
      }
    }
  });

  const pending = access.sources.map((source) => ({ source, rows: readRows(source) }));
  const students = pending.find((entry) => entry.source === "students")?.rows;
  const requests = pending.find((entry) => entry.source === "requests")?.rows;
  const inbox = pending.find((entry) => entry.source === "inbox")?.rows;
  const context = async (source: TodaySource | "team"): Promise<TodayRowsContext> => ({
    now: options.now, assign: access.assign, team,
    // Чья переписка, видно только по студентам, чаты без заявки-дубля — только по заявкам, а сколько ждёт заявка — по чатам: ждут их
    // лишь эти источники, остальные готовы сразу.
    curators: todayCaseCurators(source === "chats" || source === "team" ? await students : null),
    requestLeads: todayRequestLeads(source === "inbox" || source === "team" ? await requests : null),
    chatSince: todayChatSince(source === "requests" || source === "team" ? await inbox : null),
  });
  const reads = await Promise.all(pending.map(async ({ source, rows }) => {
    const result = todayReadOf(await rows, { kind: "own", membershipId: actor.membershipId }, await context(source));
    try { options.onSourceRead?.(result); } catch { /* the page's early start is an optimisation, never a read failure */ }
    return result;
  }));
  const rows = await Promise.all(pending.map((entry) => entry.rows));
  return Object.freeze({
    access,
    reads: Object.freeze(reads),
    team: teammates ? buildTodayTeam(rows, actor.membershipId, await context("team"), await teammates) : [],
    stages: todayStages(rows),
  });
}
