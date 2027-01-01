import { isStaffPreview, staffHasPermission, staffPresentationCan } from "../platform-access.ts";
import "server-only";

import type { ActivePlatformActor } from "../platform-auth";
import type { PlatformAdmissionsTaskQueueCursor, PlatformAdmissionsTaskQueueRow } from "../platform-admissions-task-contract";
import type { getPlatformAdmissionsTaskWorkspace, listPlatformAdmissionsTaskQueue } from "../platform-admissions-workspace";
import type { listPlatformStudentCases } from "../platform-admissions";
import type { listStaffParticipants, listStaffTaskAssignees, listStaffTaskPages, listStaffTasks } from "../server/platform-staff-task-repository";
import type { StaffTask, StaffTaskCursor } from "../platform-staff-task-contract";
import { shiftDay } from "../../components/staff/calendar/types.ts";
import type { TaskQueueKind, TaskQueueView, TaskQueueWindow } from "./task-queue.ts";

type StaffTaskWorkspaceReaders = Readonly<{
  listStaffParticipants: typeof listStaffParticipants;
  listStaffTaskAssignees: typeof listStaffTaskAssignees;
  listStaffTasks: typeof listStaffTasks;
  listStaffTaskPages: typeof listStaffTaskPages;
  listPlatformAdmissionsTaskQueue: typeof listPlatformAdmissionsTaskQueue;
  listPlatformStudentCases: typeof listPlatformStudentCases;
  getPlatformAdmissionsTaskWorkspace: typeof getPlatformAdmissionsTaskWorkspace;
}>;

/**
 * Предел одного чтения при окне 1: открытые рабочие задачи — 10 страниц по 50 одним обращением (`staff_task_list_pages_v1`),
 * закрытые — 2 такие же, задачи по студентам — по 3 страницы по 100 на каждую часть очереди. Окно 2 и 4 («Показать больше задач»)
 * умножает предел. Неполное чтение не прячется: `cutOff` называет упёршиеся виды, и экран говорит это словами.
 */
export const TASK_READ_PAGES = Object.freeze({ staff: 10, finished: 2, case: 3 });
export const CASE_QUEUE_PAGE_SIZE = 100;
/** Сколько дней назад очередь по студентам читается отдельно от совсем старого. */
const RECENT_DAYS = 30;
/** Задачи без срока очередь ставит в самый конец (9999-12-31): чтение с этого места отдаёт только их. */
const BEFORE_NO_DUE: PlatformAdmissionsTaskQueueCursor = Object.freeze({ sortAt: "9999-12-30T00:00:00.000Z", caseTaskId: "00000000-0000-4000-8000-000000000000" });

type CaseQueuePart = Readonly<{ dueFrom?: string; dueTo?: string; cursor?: PlatformAdmissionsTaskQueueCursor }>;

/**
 * Очередь по студентам (`staff_case_task_queue`) идёт по сроку и отдаёт вместе с открытыми давно закрытые задачи: одним чтением они
 * заняли бы предел раньше сегодняшних. Поэтому она читается рядом четырьмя частями — давние, последний месяц, с сегодняшнего дня
 * и без срока, — и предел у каждой свой.
 */
function caseQueueParts(today: string): readonly CaseQueuePart[] {
  return [
    { dueTo: shiftDay(today, -RECENT_DAYS - 1) },
    { dueFrom: shiftDay(today, -RECENT_DAYS), dueTo: shiftDay(today, -1) },
    { dueFrom: today },
    { cursor: BEFORE_NO_DUE },
  ];
}

async function productionReaders(): Promise<StaffTaskWorkspaceReaders> {
  const [staff, admissions, workspace] = await Promise.all([
    import("../server/platform-staff-task-repository.ts"),
    import("../platform-admissions.ts"),
    import("../platform-admissions-workspace.ts"),
  ]);
  return {
    listStaffParticipants: staff.listStaffParticipants,
    listStaffTaskAssignees: staff.listStaffTaskAssignees,
    listStaffTasks: staff.listStaffTasks,
    listStaffTaskPages: staff.listStaffTaskPages,
    listPlatformAdmissionsTaskQueue: workspace.listPlatformAdmissionsTaskQueue,
    listPlatformStudentCases: admissions.listPlatformStudentCases,
    getPlatformAdmissionsTaskWorkspace: workspace.getPlatformAdmissionsTaskWorkspace,
  };
}

export type StaffTaskWorkspaceOptions = Readonly<{
  view: TaskQueueView;
  /** Нужны ли сами задачи: у страницы «Задачи по лиду» общего списка нет. */
  list: boolean;
  /** «Сделано»: рядом с открытыми читаются закрытые рабочие задачи. */
  finished: boolean;
  /** Сегодня в Бишкеке, YYYY-MM-DD: от него считаются части очереди по студентам. */
  today: string;
  window: TaskQueueWindow;
  taskId: string | null;
  selectedCaseId: string | null;
}>;

/**
 * Права видны заранее: вкладка «Вся команда» — Admin, тем, кто ведёт задачи
 * по студентам (`task.manage`: куратор видит задачи своих дел, в том числе
 * назначенные коллегам), и руководителям с областью отдела или направления
 * (их `staff.task.read` шире собственных задач). Сотруднику с областью «свои»
 * «все доступные» совпали бы с «Мои» и «Поставил я», и вкладка обещала бы
 * больше, чем есть. Это подсказка интерфейса: строки по-прежнему отбирает сервер.
 */
export function taskQueueAccess(actor: ActivePlatformActor) {
  const canReadCases = staffPresentationCan(actor, "admissions.read");
  const canReadCaseTasks = staffHasPermission(actor, "task.manage") && (!isStaffPreview(actor) || canReadCases);
  const canReadStaffTasks = staffHasPermission(actor, "staff.task.read");
  const managesTeam = !isStaffPreview(actor) && canReadStaffTasks
    && actor.assignments.some((assignment) => assignment.scope.kind === "department" || assignment.scope.kind === "direction");
  return Object.freeze({ canReadCases, canReadCaseTasks, canReadStaffTasks, teamView: canReadCaseTasks || managesTeam });
}

export async function readStaffTaskWorkspace(
  actor: ActivePlatformActor,
  options: StaffTaskWorkspaceOptions,
  dependencies: Readonly<{ readers?: StaffTaskWorkspaceReaders }> = {},
) {
  const { listStaffParticipants, listStaffTaskAssignees, listStaffTasks, listStaffTaskPages,
    listPlatformAdmissionsTaskQueue, listPlatformStudentCases,
    getPlatformAdmissionsTaskWorkspace } = dependencies.readers ?? await productionReaders();
  const { canReadCases, canReadCaseTasks, canReadStaffTasks, teamView } = taskQueueAccess(actor);
  const canReadStaffDirectory = ["staff.task.read", "staff.task.create", "staff.task.edit", "staff.task.complete"].some(key => staffHasPermission(actor, key));
  // Справочники сотрудников и очереди не зависят друг от друга: одним
  // заходом (план A, 16.10.2026), а не справочники, потом очереди.
  // Исполнителей чужой или удалённой задачи база не отдаёт. Такая ссылка не должна ронять список: отказ откладывается
  // и всплывает, только если сама задача прочиталась (тогда это настоящий сбой).
  const assigneesFailure: { error?: unknown } = {};
  async function readAssignees() {
    if (isStaffPreview(actor) || !staffHasPermission(actor, options.taskId ? "staff.task.edit" : "staff.task.create")) return [];
    try {
      return await listStaffTaskAssignees(actor, options.taskId);
    } catch (error) {
      if (!options.taskId) throw error;
      assigneesFailure.error = error;
      return [];
    }
  }
  const directoryRead = Promise.all([
    canReadStaffDirectory ? listStaffParticipants(actor) : [],
    readAssignees(),
  ]);
  directoryRead.catch(() => {});

  type Read<Row> = Readonly<{ rows: readonly Row[]; complete: boolean }>;
  // Открытые рабочие задачи — одним обращением; больше его предела («Показать больше задач») — дальше страницами с последней строки.
  async function readOpenStaff(): Promise<Read<StaffTask>> {
    const first = await listStaffTaskPages(actor, { view: options.view, status: "active", maxPages: TASK_READ_PAGES.staff });
    const rows = [...first.rows];
    const last = rows.at(-1);
    if (first.complete || !last) return { rows, complete: first.complete };
    let cursor: StaffTaskCursor | null = { updatedAt: last.updatedAt, id: last.id };
    for (let page = TASK_READ_PAGES.staff; page < TASK_READ_PAGES.staff * options.window; page += 1) {
      const result = await listStaffTasks(actor, { view: options.view, status: "active", cursor });
      rows.push(...result.rows);
      cursor = result.nextCursor;
      if (!cursor) return { rows, complete: true };
    }
    return { rows, complete: false };
  }
  async function readCasePart({ cursor: from = undefined, ...bounds }: CaseQueuePart): Promise<Read<PlatformAdmissionsTaskQueueRow>> {
    const rows: PlatformAdmissionsTaskQueueRow[] = [];
    let cursor: PlatformAdmissionsTaskQueueCursor | null = from ?? null;
    for (let page = 0; page < TASK_READ_PAGES.case * options.window; page += 1) {
      const result = await listPlatformAdmissionsTaskQueue(actor, { pageSize: CASE_QUEUE_PAGE_SIZE, cursor, ...bounds });
      rows.push(...result.rows);
      cursor = result.nextCursor;
      if (!cursor) return { rows, complete: true };
    }
    return { rows, complete: false };
  }
  async function readCases(): Promise<Read<PlatformAdmissionsTaskQueueRow>> {
    const parts = await Promise.all(caseQueueParts(options.today).map(readCasePart));
    // Части читаются рядом: задача, чей срок сменили в этот миг, могла попасть в две.
    const rows = new Map(parts.flatMap((part) => part.rows).map((row) => [row.caseTaskId, row]));
    return { rows: [...rows.values()], complete: parts.every((part) => part.complete) };
  }

  // «Поставил я» у задач по студентам невозможен: строка очереди не несёт автора.
  const readsStaff = canReadStaffTasks && options.list;
  const readsCases = canReadCaseTasks && options.list && options.view !== "created";
  const [[participants, assignees], staffQueue, finishedStaff, caseQueue, selectedTaskPage, selectedCasePage] = await Promise.all([
    directoryRead,
    readsStaff ? readOpenStaff() : null,
    readsStaff && options.finished ? listStaffTaskPages(actor, { view: options.view, status: "completed", maxPages: TASK_READ_PAGES.finished * options.window }) : null,
    readsCases ? readCases() : null,
    options.taskId && canReadStaffTasks ? listStaffTasks(actor, { view: "all", status: "all", taskId: options.taskId }) : null,
    canReadCases && options.selectedCaseId ? listPlatformStudentCases(actor, { studentCaseId: options.selectedCaseId, state: "active", pageSize: 1 }) : null,
  ]);
  if (assigneesFailure.error && selectedTaskPage?.rows[0]) throw assigneesFailure.error;
  const caseRow = selectedCasePage?.rows[0];
  const caseWorkspace = options.selectedCaseId && canReadCases && staffHasPermission(actor, "task.create")
    ? await getPlatformAdmissionsTaskWorkspace(actor, options.selectedCaseId) : null;
  // Виды, чьё чтение упёрлось в предел; пусто — очередь прочитана целиком.
  const cutOff: TaskQueueKind[] = [
    ...(staffQueue && !staffQueue.complete ? ["staff" as const] : []),
    ...(caseQueue && !caseQueue.complete ? ["case" as const] : []),
  ];
  return {
    queue: {
      staff: staffQueue?.rows ?? [], cases: caseQueue?.rows ?? [], cutOff,
      finishedStaff: options.finished ? finishedStaff?.rows ?? [] : null, finishedComplete: finishedStaff?.complete ?? true,
    },
    selectedTask: selectedTaskPage?.rows[0] ?? null,
    selectedCase: caseRow?.access === "full" && caseRow.studentCase.state === "active" ? { id: caseRow.studentCase.studentCaseId, name: caseRow.studentCase.studentDisplayName } : null,
    participants, assignees, canReadCases, canReadCaseTasks, canReadStaffTasks, teamView,
    caseAssignees: caseWorkspace?.assignees.map(({ membershipId, displayName }) => ({ membershipId, displayName })) ?? [],
  };
}
