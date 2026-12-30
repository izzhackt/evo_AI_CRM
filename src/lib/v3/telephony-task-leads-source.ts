import "server-only";

import { admissionsDirectPhone } from "../admissions-direct-student-contract.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import { readStaffTaskLeadContext, readStaffTaskLeadRefs, STAFF_TASK_LEAD_REFS_LIMIT, type StaffTaskCallClient, type StaffTaskLeadRef } from "../server/platform-staff-task-repository.ts";
import { formatFullPhone } from "../phone-display.ts";
import { isCallbackTaskTitle } from "./telephony-dial.ts";
import { callerDisplayName } from "./wording.ts";
import type { QueueTask } from "./task-queue.ts";
import { compareTodayItems, type TodayItem } from "./today-queue.ts";

/**
 * Чей лид у рабочей задачи («Телефония Beeline KG», срез T8: задача «Перезвонить клиенту» несёт лид).
 * Строка «Сегодня» и «Задач» и панель задачи называют клиента и дают позвонить. Панель одной задачи читает
 * `staff_task_lead_context` под сессией сотрудника; строки списков — чтением многих сразу, `staff_task_lead_refs_v1` (миграция 367),
 * которое внутри вызывает те же `staff_task_context` и `staff_task_lead_context`: чужой лид или закрытая задача не
 * отдают имени. Любой сбой — задача остаётся как была. У клиента звонка без открытого лида `leadId` и `href` — null: имя и номер
 * есть, карточки и «Позвонить» нет.
 */
export type TaskLeadRef = Readonly<{ leadId: string | null; name: string; href: string | null }>;

export function leadCardHref(leadId: string): string {
  return `/profile?id=${encodeURIComponent(leadId)}`;
}

/** Имя лида под сессией сотрудника; null — лид закрыт, недоступен или чтение не удалось. */
export async function readLeadRef(actor: ActivePlatformActor, leadId: string): Promise<QueueTaskLead | null> {
  try {
    // Лид, которого завёл звонок с неизвестного номера, называется здесь так же, как в «Заявках» и в «Сегодня».
    return clientOfRef(await readStaffTaskLeadContext(actor, leadId));
  } catch {
    return null;
  }
}

/** Клиент звонка без открытого лида — для панели задачи: имя и номер. */
export function callClientRef(client: StaffTaskCallClient): QueueTaskLead {
  return clientOfRef({ leadId: null, ...client });
}

/** Сколько чтений идёт рядом: столько хватает всем задачам, которые «Задачи» читают за раз (500 открытых и 100 закрытых). */
const REFS_AT_ONCE = 12;

/**
 * Лиды рабочих задач по ключу строки: одно чтение базы на каждые `STAFF_TASK_LEAD_REFS_LIMIT` задач. У задачи без лида и у задачи или
 * лида, которых сотрудник не читает, записи нет. Чтение не удалось — без клиента остаются только его строки, и `complete` это говорит.
 */
async function readRefsByKey(actor: ActivePlatformActor, tasks: readonly Readonly<{ key: string; id: string }>[]): Promise<Readonly<{ rows: readonly (readonly [string, StaffTaskLeadRef])[]; complete: boolean }>> {
  // The database refuses repeated ids (22023): each task is asked once; a repeated row shares the answer.
  const ids = [...new Set(tasks.map((task) => task.id.toLowerCase()))];
  const pages = Array.from({ length: Math.ceil(ids.length / STAFF_TASK_LEAD_REFS_LIMIT) }, (_, page) => ids.slice(page * STAFF_TASK_LEAD_REFS_LIMIT, (page + 1) * STAFF_TASK_LEAD_REFS_LIMIT));
  const byTask = new Map<string, StaffTaskLeadRef>();
  let complete = true;
  for (let at = 0; at < pages.length; at += REFS_AT_ONCE) {
    await Promise.all(pages.slice(at, at + REFS_AT_ONCE).map(async (page) => {
      try {
        for (const ref of await readStaffTaskLeadRefs(actor, page)) byTask.set(ref.taskId, ref);
      } catch {
        complete = false;
      }
    }));
  }
  const rows = tasks.flatMap((task) => {
    const ref = byTask.get(task.id.toLowerCase());
    return ref ? [[task.key, ref] as const] : [];
  });
  return { rows, complete };
}

type ClientRef = Omit<StaffTaskLeadRef, "taskId">;

function leadOfRef(ref: ClientRef): TaskLeadRef {
  return Object.freeze({ leadId: ref.leadId, name: callerDisplayName(ref.clientDisplayName, ref.clientPhone), href: ref.leadId === null ? null : leadCardHref(ref.leadId) });
}

export async function readTaskLeadRefs(actor: ActivePlatformActor, tasks: readonly Readonly<{ key: string; id: string }>[]): Promise<Readonly<Record<string, TaskLeadRef>>> {
  return Object.freeze(Object.fromEntries((await readRefsByKey(actor, tasks)).rows.map(([key, ref]) => [key, leadOfRef(ref)])));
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

/** Клиент задачи в «Задачах»: ещё и номер — его видно в обзвоне, когда звонят со своего телефона. null — номера нет или он уже стоит именем. */
export type QueueTaskLead = TaskLeadRef & Readonly<{ phone: string | null }>;

/**
 * Номер, по которому звонить. Форма лида и сайт принимают номер Кыргызстана и без кода страны («0700…», «700…»): прочитанный как
 * международный он стал бы чужим. Код дописывает то же правило, каким база узнаёт клиента по звонку (`person_phone_match_keys`, 281).
 * Номер другой страны без «+» неоднозначен: он стоит так, как записан.
 */
function numberToCall(stored: string | null): string | null {
  const typed = stored?.trim() ?? "";
  const bare = /^(?:9960)?(\d{9})$/u.exec(typed.replace(/[\s().-]/gu, ""));
  const full = admissionsDirectPhone(bare ? `+996${bare[1]}` : typed);
  return formatFullPhone(full) ?? (typed || null);
}

function clientOfRef(ref: ClientRef): QueueTaskLead {
  const phone = numberToCall(ref.clientPhone);
  const lead = leadOfRef({ ...ref, clientPhone: phone });
  return Object.freeze({ ...lead, phone: phone && lead.name.includes(phone) ? null : phone });
}

/**
 * Клиенты рабочих задач в «Задачах» по ключу строки (`staff:<id>`): каждая прочитанная задача называет своего клиента, а не только
 * перезвон — иначе непонятно, о ком она, и её нет в стопке «По лидам». Кого можно назвать, решает база. `complete: false` — часть чтений
 * не удалась: у каких-то задач клиент есть, но не назван, и число «По лидам» неполное.
 */
export async function readQueueTaskLeads(actor: ActivePlatformActor, tasks: readonly QueueTask[]): Promise<Readonly<{ clients: Readonly<Record<string, QueueTaskLead>>; complete: boolean }>> {
  const { rows, complete } = await readRefsByKey(actor, tasks.filter((task) => task.kind === "staff"));
  const clients = Object.fromEntries(rows.map(([key, ref]): [string, QueueTaskLead] => [key, clientOfRef(ref)]));
  return Object.freeze({ clients: Object.freeze(clients), complete });
}
