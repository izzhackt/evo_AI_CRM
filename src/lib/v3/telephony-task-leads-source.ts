import "server-only";

import type { ActivePlatformActor } from "../platform-auth.ts";
import { readStaffTaskLeadContext, readStaffTaskLeadRefs, STAFF_TASK_LEAD_REFS_LIMIT, type StaffTaskLeadRef } from "../server/platform-staff-task-repository.ts";
import { isCallbackTaskTitle } from "./telephony-dial.ts";
import { callerDisplayName } from "./wording.ts";
import type { QueueTask } from "./task-queue.ts";
import { compareTodayItems, type TodayItem } from "./today-queue.ts";

/**
 * Чей лид у рабочей задачи («Телефония Beeline KG», срез T8: задача «Перезвонить клиенту» несёт лид).
 * Строка «Сегодня» и «Задач» и панель задачи называют клиента и дают позвонить. Панель одной задачи читает
 * `staff_task_lead_context` под сессией сотрудника; строки списков — чтением многих сразу, `staff_task_lead_refs_v1` (миграция 367),
 * которое внутри вызывает те же `staff_task_context` и `staff_task_lead_context`: чужой лид или закрытая задача не
 * отдают имени. Любой сбой — задача остаётся как была.
 */
export type TaskLeadRef = Readonly<{ leadId: string; name: string; href: string }>;

export function leadCardHref(leadId: string): string {
  return `/profile?id=${encodeURIComponent(leadId)}`;
}

/** Имя лида под сессией сотрудника; null — лид закрыт, недоступен или чтение не удалось. */
export async function readLeadRef(actor: ActivePlatformActor, leadId: string): Promise<TaskLeadRef | null> {
  try {
    const lead = await readStaffTaskLeadContext(actor, leadId);
    // Лид, которого завёл звонок с неизвестного номера, называется здесь так же, как в «Заявках» и в «Сегодня».
    return Object.freeze({ leadId: lead.leadId, name: callerDisplayName(lead.clientDisplayName, lead.clientPhone), href: leadCardHref(lead.leadId) });
  } catch {
    return null;
  }
}

/**
 * Лиды рабочих задач по ключу строки: одно чтение базы на каждые `STAFF_TASK_LEAD_REFS_LIMIT` задач, чтения идут рядом. У задачи
 * без лида и у задачи или лида, которых сотрудник не читает, записи нет. Чтение не удалось — без клиента остаются только его строки.
 */
export async function readTaskLeadRefs(actor: ActivePlatformActor, tasks: readonly Readonly<{ key: string; id: string }>[]): Promise<Readonly<Record<string, TaskLeadRef>>> {
  // The database refuses repeated ids (22023): each task is asked once; a repeated row shares the answer.
  const ids = [...new Set(tasks.map((task) => task.id.toLowerCase()))];
  const pages = Array.from({ length: Math.ceil(ids.length / STAFF_TASK_LEAD_REFS_LIMIT) }, (_, page) => ids.slice(page * STAFF_TASK_LEAD_REFS_LIMIT, (page + 1) * STAFF_TASK_LEAD_REFS_LIMIT));
  const refs = await Promise.all(pages.map((page) => readStaffTaskLeadRefs(actor, page).catch((): readonly StaffTaskLeadRef[] => [])));
  const byTask = new Map(refs.flat().map((ref) => [ref.taskId, ref]));
  return Object.freeze(Object.fromEntries(tasks.flatMap((task): [string, TaskLeadRef][] => {
    const ref = byTask.get(task.id.toLowerCase());
    return ref ? [[task.key, Object.freeze({ leadId: ref.leadId, name: callerDisplayName(ref.clientDisplayName, ref.clientPhone), href: leadCardHref(ref.leadId) })]] : [];
  })));
}

/** Задача-перезвон телефонии, которую строка «Сегодня» несёт сама (`staff:<id>`). */
function callbackTask(item: Pick<TodayItem, "key" | "task">): boolean {
  return item.task?.kind === "staff" && item.task.key === item.key && isCallbackTaskTitle(item.task.title);
}

/**
 * Лиды, начатые заранее: страница стартует чтение, как только прочитан источник задач, не дожидаясь остальных источников и
 * сборки групп. Берутся задачи-перезвоны в том порядке, в каком их увидят (не больше `TODAY_TASK_LEAD_PREFETCH_CAP`);
 * `readTodayTaskLeads` потом дочитывает недостающие.
 */
export type TodayTaskLeadPrefetch = Readonly<{
  /** Ключи строк, для которых чтение начато. */
  keys: ReadonlySet<string>;
  /** Никогда не отклоняется: сбой — пустой ответ. */
  refs: Promise<Readonly<Record<string, TaskLeadRef>>>;
}>;

export const TODAY_TASK_LEAD_PREFETCH_CAP = 30;
/** Сколько перезвонов страница называет по клиенту: каждую свою строку, а у руководителя — до 30 у каждого из десяти человек. */
export const TODAY_TASK_LEAD_LIMIT = 300;

export function prefetchTodayTaskLeads(actor: ActivePlatformActor, items: readonly TodayItem[], today: string): TodayTaskLeadPrefetch {
  const tasks = items.filter(callbackTask).sort((left, right) => compareTodayItems(left, right, today))
    .slice(0, TODAY_TASK_LEAD_PREFETCH_CAP).map((item) => ({ key: item.key, id: item.task!.id }));
  return Object.freeze({ keys: new Set(tasks.map((task) => task.key)), refs: readTaskLeadRefs(actor, tasks) });
}

/**
 * Лиды рабочих задач «Сегодня» по ключу строки (`staff:<id>`): только у задач-перезвонов самой телефонии
 * (`isCallbackTaskTitle`) — остальные рабочие задачи не читаются вовсе. Строки приходят в том порядке, в каком их увидят
 * (`todayItemsByView`): читаются первые `TODAY_TASK_LEAD_LIMIT`; дальше строка остаётся без клиента — это дальняя часть списка, а
 * не его начало.
 */
export async function readTodayTaskLeads(
  actor: ActivePlatformActor,
  items: readonly TodayItem[],
  prefetch: TodayTaskLeadPrefetch | null = null,
): Promise<Readonly<Record<string, TaskLeadRef>>> {
  const callbacks = items.filter(callbackTask);
  const tasks = callbacks.slice(0, TODAY_TASK_LEAD_LIMIT);
  const early = prefetch ? await prefetch.refs : {};
  const late = await readTaskLeadRefs(actor, tasks.filter((item) => !prefetch?.keys.has(item.key)).map((item) => ({ key: item.key, id: item.task!.id })));
  const found = { ...early, ...late };
  return Object.freeze(Object.fromEntries(callbacks.flatMap((item): [string, TaskLeadRef][] => (item.key in found ? [[item.key, found[item.key]]] : []))));
}

/**
 * Сколько задач списка «Задач» перечитывается за раз: первые по порядку списка; у остальных строка остаётся без клиента.
 * Одно чтение базы на весь список; больше 15 строк с клиентом не нужно.
 */
const QUEUE_LEAD_LIMIT = 15;

/**
 * Лиды задач-перезвонов в списке «Задач» по ключу строки (`staff:<id>`): строка называет клиента и даёт
 * позвонить, как на «Сегодня». Читаются только задачи самой телефонии (`isCallbackTaskTitle`), первые по порядку списка.
 */
export async function readQueueTaskLeads(actor: ActivePlatformActor, tasks: readonly QueueTask[]): Promise<Readonly<Record<string, TaskLeadRef>>> {
  const callbacks = tasks
    .filter((task) => task.kind === "staff" && isCallbackTaskTitle(task.title))
    .slice(0, QUEUE_LEAD_LIMIT);
  return readTaskLeadRefs(actor, callbacks);
}
