/**
 * Как «Сегодня» читается на странице (27.12.2026): чей список открыт, его числа и строки, слова строки. Чистая логика без React и
 * запросов: чьи это строки и в каких они группах, решают `today-queue.ts` и `today-team.ts`.
 */
import { dayDelta } from "../../components/staff/calendar/types.ts";
import { dueWordOf, formatQueueDay, type DueWordView } from "../../components/staff/queue/due-bucket.ts";
import { queueHref } from "../../components/staff/queue/queue-url.ts";
import { dayInOrganizationTimezone, projectPlatformTaskDeadline } from "../platform-task-deadline.ts";
import { formatWaitShort, waitingMinutes } from "./inbox-wait.ts";
import { TODAY_BANDS, TODAY_HORIZON_DAYS, compareTodayItems, type TodayBand, type TodayDue, type TodayItem, type TodaySection } from "./today-queue.ts";
import type { TodayBoard, TodayDepartment, TodayList } from "./today-team.ts";

/** Группа коротко — над её числом; `full` — подсказка там, где короткое слово сказало не всё. */
export const TODAY_BAND_WORDS: Readonly<Record<TodayBand, Readonly<{ label: string; full?: string }>>> = {
  overdue: { label: "Просрочено" },
  today: { label: "Сегодня" },
  calls: { label: "Звонки" },
  waiting: { label: "Ждут" },
  no_step: { label: "Без шага", full: "Без следующего шага" },
  upcoming: { label: "Ближайшие", full: `Ближайшие ${TODAY_HORIZON_DAYS} дней` },
};

// --- Чей список --------------------------------------------------------------

const ALL = "all";

/** Адрес списка: чей он (`who`) и какая группа открыта (`group`) — после «#», см. `useTodayAddress`. Без них — как страница открывается сама. */
export function todayHref(who: string | null, band: TodayBand | null): string {
  return queueHref("/main", { who: who === ALL ? null : who, group: band }).replace("?", "#");
}

/** Что открыто по адресу (`location.hash`). */
export function todayAddress(hash: string): Readonly<{ who: string | null; group: string | null }> {
  const asked = new URLSearchParams(hash.replace(/^#/, ""));
  return { who: asked.get("who"), group: asked.get("group") };
}

export type TodaySelection = Readonly<{
  /** Ключ вкладки: отдел, человек, ничьё отдела или `own`; `all` — весь единственный отдел, а у сотрудника — его список. */
  who: string;
  /** Открытый отдел: его люди стоят вторым рядом вкладок. */
  department: TodayDepartment | null;
  /** Списки, из которых собраны числа и строки. */
  lists: readonly TodayList[];
}>;

/**
 * Чей список открыт. Отделов несколько — всегда один из них: общей вкладки «Все» нет (решение владельца 28.12.2026). Ключа из адреса на
 * странице уже нет (последней ничьей заявке назначили ответственного) — открыт его отдел; отдела адрес не назвал — первый.
 */
export function todaySelection({ departments, own }: TodayBoard, who: string | null): TodaySelection {
  for (const department of departments) {
    const list = department.lists.find((entry) => entry.key === who);
    if (list) return { who: list.key, department, lists: [list] };
  }
  if (departments.length > 0 && who === own.key && own.rows.length > 0) return { who: own.key, department: null, lists: [own] };
  if (departments.length > 1) {
    const department = departments.find(({ section }) => who?.split("-")[0] === section) ?? departments[0];
    return { who: department.section, department, lists: department.lists };
  }
  return { who: ALL, department: null, lists: [...departments.flatMap((department) => department.lists), own] };
}

const sum = (counts: readonly (number | null)[]): number | null =>
  counts.reduce<number | null>((total, count) => (total === null || count === null ? null : total + count), 0);

/** Числа открытого списка. Прочитано не целиком хотя бы у одного — числа нет: меньшее, чем есть, — неправда. */
export function todayCounts(lists: readonly TodayList[]): Readonly<Record<TodayBand, number | null>> {
  return Object.fromEntries(TODAY_BANDS.map((band) => [band, sum(lists.map((list) => list.counts[band]))])) as Record<TodayBand, number | null>;
}

/** Число у имени: сколько строк открытой группы, а без неё — сколько всего. */
function tabCount(lists: readonly TodayList[], group: TodayBand | null): number | null {
  const counts = todayCounts(lists);
  return group ? counts[group] : sum(Object.values(counts));
}

export type TodayTab = Readonly<{ key: string; label: string; title?: string; count: number | null }>;
export type TodayTabRow = Readonly<{ label: string; value: string; tabs: readonly TodayTab[] }>;

/**
 * Вкладки руководителя. Ведёт один отдел — сразу его люди; видит несколько — отделы, а люди вторым рядом, только когда отдел открыт.
 * У сотрудника вкладок нет: список один. Нажато число («Просрочено», «Звонки») — у имён стоит оно же: видно, у кого сколько.
 */
export function todayTabRows(board: TodayBoard, { who, department }: TodaySelection, group: TodayBand | null = null): readonly TodayTabRow[] {
  const { departments, own } = board;
  if (departments.length === 0) return [];
  const tabOf = (list: TodayList): TodayTab => ({ key: list.key, label: list.label, count: tabCount([list], group), ...(list.name === list.label ? {} : { title: list.name }) });
  const mine: TodayTab[] = own.rows.length ? [{ key: own.key, label: own.name, count: tabCount([own], group) }] : [];
  if (departments.length === 1) {
    const [{ title, lists }] = departments;
    return [{ label: title, value: who, tabs: [{ key: ALL, label: "Весь отдел", count: tabCount([...lists, own], group) }, ...lists.map(tabOf), ...mine] }];
  }
  const first: TodayTabRow = {
    label: "Чей день",
    value: department?.section ?? who,
    tabs: [...departments.map(({ section, title }) => ({ key: section, label: title })), ...mine].map((tab) => ({ ...tab, count: null })),
  };
  // Один человек в отделе — второй ряд повторил бы первый.
  if (!department || department.lists.length < 2) return [first];
  const everyone = { key: department.section, label: department.section === "work" ? "Все" : "Весь отдел", count: tabCount(department.lists, group) };
  return [first, { label: department.title, value: who, tabs: [everyone, ...department.lists.map(tabOf)] }];
}

// --- Строки --------------------------------------------------------------------

export type TodayLine = Readonly<{
  key: string;
  item: TodayItem;
  /** Ключ списка, в котором стоит строка. */
  list: string;
  /** Чья: «Нурай О.», «Вы», а у ничьей — «Без ответственного», «Без куратора». */
  owner: string;
}>;

/** Все строки страницы одним порядком: от срочного к ближайшему, внутри группы — как у самого сотрудника. */
export function todayLines({ departments, own }: TodayBoard, today: string): readonly TodayLine[] {
  return [...departments.flatMap((department) => department.lists), own]
    .flatMap((list) => list.rows.map((item): TodayLine => ({ key: item.key, item, list: list.key, owner: item.source === "requests" ? "Без ответственного" : item.ownerless ?? list.label })))
    .sort((left, right) => compareTodayItems(left.item, right.item, today));
}

/**
 * Порядок, в котором читаются клиенты задач-перезвонов, — их число ограничено: верх общего списка, верх «Звонков», дальше звонки по
 * одному из списка каждого. Иначе один человек с длинным списком забрал бы все имена. Последним — всё остальное: перезвоны на будущие
 * дни стоят в «Ближайших», и без этого их строка оставалась без клиента и кнопки звонка.
 */
export function todayItemsByView(board: TodayBoard, today: string, visible: number): readonly TodayItem[] {
  const callsOf = (rows: readonly TodayItem[]) => rows.filter((item) => item.band === "calls");
  const all = todayLines(board, today).map((line) => line.item);
  const lists = [...board.departments.flatMap((department) => department.lists), board.own].map((list) => callsOf(list.rows));
  const longest = Math.max(...lists.map((calls) => calls.length));
  const turns = Array.from({ length: longest }, (_, index) => lists.flatMap((calls) => calls.slice(index, index + 1)));
  return [...new Set([...all.slice(0, visible), ...callsOf(all).slice(0, visible), ...turns.flat(), ...all])];
}

// --- Слова -----------------------------------------------------------------------

const SUBJECTS: Readonly<Record<TodaySection, string>> = { sales: "Клиент", admissions: "Студент", work: "Задача" };

/** О ком строки: заголовок первой колонки. */
export function todaySubject(board: TodayBoard, { department }: TodaySelection): string {
  return SUBJECTS[department?.section ?? (board.departments.length > 1 ? "sales" : board.home)];
}

export type TodayWord = DueWordView & Readonly<{
  /** Дата словами для подсказки («25.12 10:00») и машинная для `<time>`; null — даты нет. */
  title: string | null;
  dateTime: string | null;
}>;

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const plain = (text: string): TodayWord => ({ text, tone: "upcoming", title: null, dateTime: null });

/**
 * Срок: «прошёл 3 дн», «сегодня 15:00», «завтра». Открыта группа «Сегодня» — только время: день у всех строк один.
 * «Прошёл» говорит только задача (`task`); прошедший срок шага лида — просто его дата.
 */
function dueWord(due: TodayDue, now: Date, group: TodayBand | null, task: boolean): TodayWord | null {
  const { day, minutes } = projectPlatformTaskDeadline(due.dueOn, due.dueAt, now);
  const view = dueWordOf(due, now);
  if (day === null || view === null) return null;
  const today = dayInOrganizationTimezone(now);
  const time = minutes === null ? null : clock(minutes);
  const date = { title: [formatQueueDay(day, today), time].filter(Boolean).join(" "), dateTime: due.dueAt ?? day };
  if (view.tone === "today" && group === "today") return time ? { text: time, tone: "upcoming", ...date } : null;
  if (view.tone === "overdue" && !task) return { text: date.title, tone: "upcoming", ...date };
  if (day !== today || time === null) return { ...view, ...date };
  return { text: view.tone === "overdue" ? `прошёл в ${time}` : `${view.text} ${time}`, tone: view.tone, ...date };
}

/**
 * Сколько ждёт: пока не прошли сутки — часы и минуты, как в Inbox («ждёт 4 ч»), дальше «ждёт 5 дн»; известен только день —
 * «пришло сегодня»; неизвестно — просто «ждёт», а в открытой группе и этого слова нет.
 */
function waitWord({ since, waitingDays }: TodayItem, now: Date, group: TodayBand | null): TodayWord | null {
  const today = dayInOrganizationTimezone(now);
  const moment = since ? new Date(since) : null;
  const day = moment && Number.isFinite(moment.getTime()) ? dayInOrganizationTimezone(moment) : null;
  const days = day ? dayDelta(day, today) : waitingDays;
  if (days === null) return group === null ? plain("ждёт") : null;
  const minutes = day && since ? waitingMinutes(since, now.getTime()) : null;
  const text = minutes !== null && minutes < 24 * 60 ? `ждёт ${formatWaitShort(minutes)}` : days > 0 ? `ждёт ${days} дн` : "пришло сегодня";
  return { ...plain(text), title: day ? formatQueueDay(day, today) : null, dateTime: day ? since : null };
}

/** Клиент задачи-перезвона: задача его не называет, имя и этап читает страница (`readTodayTaskLeads`). Без открытого лида — только имя. */
export type TodayTaskLead = Readonly<{ leadId: string | null; name: string; href: string | null; stage: string | null }>;

export type TodayRowWords = Readonly<{ name: string; note: string | null; stage: string | null; word: TodayWord | null }>;

/** Что сделать. У рабочей задачи без клиента это её название: оно стоит на месте имени, и второй раз его не пишут. */
export function todayNote(item: TodayItem, lead: TodayTaskLead | null): string | null {
  return [lead ? item.title : item.note, item.task?.caseState === "closed" ? "дело закрыто" : null].filter(Boolean).join(" · ") || null;
}

/**
 * Слова строки: кто, что сделать, на каком он этапе, срок. С клиентом (`lead`) название задачи-перезвона — это «что сделать».
 * `group` — открытая группа: её имя уже стоит над числом, и строка его не повторяет.
 */
export function todayRowWords(item: TodayItem, now: Date, { lead, group }: Readonly<{ lead: TodayTaskLead | null; group: TodayBand | null }>): TodayRowWords {
  const still = item.stageDays ? `${item.stageDays} дн на этапе` : group === null ? "без шага" : null;
  return {
    name: lead?.name ?? item.who?.name ?? item.title,
    note: todayNote(item, lead),
    stage: item.stage ?? lead?.stage ?? null,
    word: item.band === "no_step" ? (still ? plain(still) : null) : item.due ? dueWord(item.due, now, group, item.source === "tasks") : waitWord(item, now, group),
  };
}
