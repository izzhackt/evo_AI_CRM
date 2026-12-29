/**
 * Стопки «Задач» (вид выбран 28.12.2026: цветные стопки, как папки «Базы знаний»).
 *
 * Открытая задача лежит ровно в одной стопке по времени: звонок клиенту — «Перезвонить», остальное — «Просрочено», «На сегодня»
 * или «Позже», поэтому их числа складываются в число вкладки и ни одна задача не теряется, какой бы необычной она ни была. «По лидам»,
 * «По студентам» и «Поручили мне» — те же задачи с другой стороны: о ком они и кто их поставил. «Сделано» — закрытые.
 * Файл чистый: без React и сервера. Права и охват уже решило чтение на сервере.
 */
import type { PlatformAdmissionsTaskQueueRow } from "../platform-admissions-task-contract.ts";
import type { StaffTask } from "../platform-staff-task-contract.ts";
import { projectPlatformTaskDeadline } from "../platform-task-deadline.ts";
import { dueBucket, type DueBucket } from "../../components/staff/queue/due-bucket.ts";
import { filterBySearch } from "../search-match.ts";
import { agentTask, missedAt } from "./task-words.ts";
import {
  compareQueueTasks, queueTaskFromCase, queueTaskFromStaff, taskIsOpen,
  type QueueTask, type TaskQueueKind, type TaskQueueView,
} from "./task-queue.ts";
import { isCallTaskTitle } from "./telephony-dial.ts";

export const TIME_PILES = ["calls", "overdue", "today", "later"] as const;
export const SIDE_PILES = ["leads", "cases", "assigned"] as const;
export const TASK_PILES = [...TIME_PILES, ...SIDE_PILES, "done"] as const;
export type TimePile = (typeof TIME_PILES)[number];
export type SidePile = (typeof SIDE_PILES)[number];
export type TaskPile = (typeof TASK_PILES)[number];
export type TaskPiles = Readonly<Record<TaskPile, readonly QueueTask[]>>;

export type TaskBoard = Readonly<{
  view: TaskQueueView;
  /** Открытые задачи вкладки: по сроку, без срока — в конце. */
  open: readonly QueueTask[];
  /** Закрытые, последние сверху; null — страница открыта не на «Сделано», и они не читались. */
  finished: readonly QueueTask[] | null;
  /** Виды, чьё чтение упёрлось в предел: их числа — «не меньше». */
  cutOff: readonly TaskQueueKind[];
  finishedComplete: boolean;
}>;

function inView(task: QueueTask, view: TaskQueueView, actorMembershipId: string): boolean {
  if (view === "mine") return task.assigneeMembershipId === actorMembershipId;
  if (view === "created") return task.kind === "staff" && task.creatorMembershipId === actorMembershipId;
  return true;
}

/**
 * Два чтения — рабочие задачи и задачи по студентам — в один список вкладки. Очередь по студентам отдаёт и закрытые, поэтому
 * «Сделано» берёт их из тех же строк; рабочие закрытые приходят своим чтением.
 */
export function buildTaskBoard(input: Readonly<{
  view: TaskQueueView;
  staff: readonly StaffTask[];
  cases: readonly PlatformAdmissionsTaskQueueRow[];
  finishedStaff: readonly StaffTask[] | null;
  finishedComplete: boolean;
  cutOff: readonly TaskQueueKind[];
  actorMembershipId: string;
}>): TaskBoard {
  const seen = new Set<string>();
  const tasks = [...input.staff, ...(input.finishedStaff ?? [])].map(queueTaskFromStaff).concat(input.cases.map(queueTaskFromCase))
    .filter((task) => {
      if (seen.has(task.key)) throw new Error("Task board received a duplicate task.");
      seen.add(task.key);
      return inView(task, input.view, input.actorMembershipId);
    });
  return Object.freeze({
    view: input.view,
    open: Object.freeze(tasks.filter((task) => taskIsOpen(task.status)).sort(compareQueueTasks("open"))),
    finished: input.finishedStaff === null ? null : Object.freeze(tasks.filter((task) => !taskIsOpen(task.status)).sort(compareQueueTasks("done"))),
    cutOff: input.cutOff,
    finishedComplete: input.finishedComplete && !input.cutOff.includes("case"),
  });
}

/** Звонок «на сейчас»: срок прошёл, сегодня или не назван. Звонок на завтра и дальше ждёт своего дня в «Позже». */
export function timePile(task: QueueTask, now: Date): TimePile {
  const bucket = dueBucket(task, now, true);
  const later = bucket === "tomorrow" || bucket === "week" || bucket === "later";
  if (!later && task.kind === "staff" && isCallTaskTitle(task.title)) return "calls";
  return bucket === "overdue" || bucket === "today" ? bucket : "later";
}

/**
 * Сначала свежие: пропущенный сегодня важнее недельной давности; звонки, чей час ещё не настал, — в конце, ближайший первым. Пропущенный
 * стоит по времени последнего звонка клиента, а не по сроку: клиент ждёт уже сейчас. Звонок без срока — по времени, когда его записали.
 */
export function compareCalls(now: Date) {
  const place = (task: QueueTask): Readonly<{ at: number; waits: boolean }> => {
    const missed = missedAt(task.description, now);
    if (missed !== null) return { at: missed, waits: false };
    const { day, minutes } = projectPlatformTaskDeadline(task.dueOn, task.dueAt, now);
    if (day === null) return { at: Date.parse(task.updatedAt), waits: false };
    const at = task.dueAt === null || minutes === null ? Date.parse(`${day}T00:00:00Z`) : Date.parse(task.dueAt);
    return { at, waits: at > now.getTime() };
  };
  return (left: QueueTask, right: QueueTask): number => {
    const [a, b] = [place(left), place(right)];
    if (a.waits !== b.waits) return a.waits ? 1 : -1;
    if (a.at !== b.at) return a.waits ? a.at - b.at : b.at - a.at;
    const later = Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
    if (later) return later;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  };
}

export type PileContext = Readonly<{
  view: TaskQueueView;
  actorMembershipId: string;
  now: Date;
  /** У каких задач есть лид (ключ строки). */
  hasLead: (key: string) => boolean;
}>;

/** Поставил другой человек или ИИ-агент (его задачи записаны на ответственного за агентов, в том числе на самого сотрудника). */
function givenToMe(task: QueueTask, actorMembershipId: string): boolean {
  return task.kind === "staff" && (task.creatorMembershipId !== actorMembershipId || agentTask(task.title) !== null);
}

export function taskPiles(open: readonly QueueTask[], finished: readonly QueueTask[], context: PileContext): TaskPiles {
  const time = new Map(open.map((task) => [task.key, timePile(task, context.now)]));
  const inTime = (pile: TimePile) => open.filter((task) => time.get(task.key) === pile);
  return {
    calls: inTime("calls").sort(compareCalls(context.now)),
    overdue: inTime("overdue"),
    today: inTime("today"),
    later: inTime("later"),
    leads: open.filter((task) => time.get(task.key) !== "calls" && context.hasLead(task.key)),
    cases: open.filter((task) => task.kind === "case"),
    assigned: context.view === "mine" ? open.filter((task) => givenToMe(task, context.actorMembershipId)) : [],
    done: finished,
  };
}

export type PileAccess = Readonly<{ staffTasks: boolean; caseTasks: boolean; /** Работает с клиентами продаж: видит воронку или звонит. */ sales: boolean }>;

/** Каких стопок у этого сотрудника не бывает, тех нет вовсе; пустая, но возможная — стоит бледной, чтобы место не прыгало. */
export function shownPiles(piles: TaskPiles, view: TaskQueueView, access: PileAccess): readonly TaskPile[] {
  const staff = access.staffTasks;
  const visible: Readonly<Record<TaskPile, boolean>> = {
    calls: staff && (access.sales || piles.calls.length > 0),
    overdue: true,
    today: true,
    later: true,
    leads: staff && (access.sales || piles.leads.length > 0),
    // Автора у задач по студентам список не читает: во вкладке «Поставил я» их нет.
    cases: access.caseTasks && view !== "created",
    assigned: staff && view === "mine",
    done: true,
  };
  return TASK_PILES.filter((pile) => visible[pile]);
}

/** Что открыть первым: ближайшее дело, а не пустую стопку. */
export function firstPile(piles: TaskPiles, shown: readonly TaskPile[]): TaskPile {
  return TIME_PILES.find((pile) => shown.includes(pile) && piles[pile].length > 0) ?? "today";
}

/** Прежние адреса: `?due=`, `?status=` и `?type=case` открывают ту стопку, где эти задачи лежат теперь. */
export function pileFromAddress(read: (key: string) => string | undefined): TaskPile | null {
  const status = read("status");
  if (status === "done" || status === "completed") return "done";
  const due = read("due") ?? (status === "overdue" ? "overdue" : undefined);
  if (due === "overdue" || due === "today") return due;
  if (due === "tomorrow" || due === "week" || due === "later" || due === "none") return "later";
  return read("type") === "case" ? "cases" : null;
}

/** Стопка из «#…» адреса; чужое значение — никакой. */
export function pileFromHash(hash: string): TaskPile | null {
  const value = hash.replace(/^#/u, "");
  return TASK_PILES.find((pile) => pile === value) ?? null;
}

/** Какие чтения наполняют стопку: упёршееся в предел делает её число неполным. */
const PILE_KINDS: Readonly<Record<TaskPile, readonly TaskQueueKind[]>> = {
  calls: ["staff"], overdue: ["staff", "case"], today: ["staff", "case"], later: ["staff", "case"],
  leads: ["staff"], cases: ["case"], assigned: ["staff"], done: [],
};

export function pileIsPartial(pile: TaskPile, cutOff: readonly TaskQueueKind[]): boolean {
  return PILE_KINDS[pile].some((kind) => cutOff.includes(kind));
}

/** Число на стопке: «12», при неполном чтении «12+», а вместо неполного нуля — «…»: «ноль» тогда не доказан. */
export function pileNumber(count: number, partial: boolean): string {
  if (!partial) return String(count);
  return count === 0 ? "…" : `${count}+`;
}

export type LaterGroup = Readonly<{ bucket: DueBucket; rows: readonly QueueTask[] }>;

/** «Позже» по порядку: завтра, на этой неделе, дальше, без срока. Пустых групп нет. */
export function laterGroups(rows: readonly QueueTask[], now: Date): readonly LaterGroup[] {
  return (["tomorrow", "week", "later", "none"] as const)
    .map((bucket) => ({ bucket, rows: rows.filter((task) => dueBucket(task, now, true) === bucket) }))
    .filter((group) => group.rows.length > 0);
}

/** Поиск сразу по всем стопкам вкладки: название, клиент, студент, исполнитель и тот, кто поставил. */
export function searchTasks(tasks: readonly QueueTask[], query: string, clientName: (key: string) => string | null): readonly QueueTask[] {
  return filterBySearch(tasks, query, (task) => [task.title, clientName(task.key), task.studentDisplayName, task.assigneeDisplayName, task.creatorDisplayName]);
}
