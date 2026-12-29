/**
 * Слова строки «Задач»: о ком задача, что сделать и чего в ней необычного. Имя и дело стоят рядом, поэтому «Перезвонить клиенту» с
 * длинным описанием телефонии читается как «пропущенный звонок, сегодня 14:20». Незнакомый текст не пересказывается: показывается
 * как есть. Файл чистый: без React и сервера.
 */
import { PLATFORM_ORGANIZATION_UTC_OFFSET } from "../platform-organization-time.ts";
import { dayInOrganizationTimezone, projectPlatformTaskDeadline } from "../platform-task-deadline.ts";
import { clockLabel, dayLabel, shiftDay } from "../../components/staff/calendar/types.ts";
import { dueWordOf, formatQueueDay, queueDayWithWeekday, type DueWordView } from "../../components/staff/queue/due-bucket.ts";
import { plural } from "../../components/staff/queue/bulk-run.ts";
import type { TaskPile } from "./task-piles.ts";
import type { QueueTask } from "./task-queue.ts";
import { isCallTaskTitle } from "./telephony-dial.ts";

const AGENT_TITLE = /^\[ИИ(?: «([^»]+)»)?\]\s*(\S.*)$/u;

/** Задача ИИ-агента (миграция 317): имя агента и название без служебной приставки «[ИИ «…»]»; null — её поставил человек. */
export function agentTask(title: string): Readonly<{ agent: string | null; title: string }> | null {
  const match = AGENT_TITLE.exec(title);
  return match ? { agent: match[1] ?? null, title: match[2] } : null;
}

/** «сегодня», «вчера», «26 декабря». */
export function spokenDay(day: string, today: string): string {
  if (day === today) return "сегодня";
  if (day === shiftDay(today, -1)) return "вчера";
  return day.slice(0, 4) === today.slice(0, 4) ? dayLabel(day) : `${dayLabel(day)} ${day.slice(0, 4)}`;
}

const STAMP = String.raw`(\d{2})\.(\d{2}) в (\d{2}:\d{2})`;
const MISSED = new RegExp(`^Пропущенный входящий звонок ${STAMP}\\. Откройте карточку`, "u");
const MISSED_COUNT = /Пропущено звонков: (\d+)\./u;
const LAST = new RegExp(`Последний — ${STAMP}\\.`, "u");
const NO_ANSWER = new RegExp(`^Звонок ${STAMP} остался без ответа клиента\\.`, "u");
const NO_ANSWER_COUNT = /Недозвонов подряд: (\d+)\./u;
const AGREED = /^Отмечено «Перезвонить» на \d{2}\.\d{2} после звонка/u;
const PROMISED = /^Автоответчик сказал клиенту, что ему позвонит/u;

export type CallKind = "missed" | "unanswered" | "agreed" | "promised";

/** Откуда взялся звонок — по описанию, которое пишет сама телефония (298) и автоответчик (276); null — описание другое. */
export function callKind(description: string | null): CallKind | null {
  const text = description ?? "";
  if (MISSED.test(text)) return "missed";
  if (NO_ANSWER.test(text)) return "unanswered";
  if (AGREED.test(text)) return "agreed";
  return PROMISED.test(text) ? "promised" : null;
}

/** День и час звонка из описания. Год в нём не назван: звонок уже был, значит это последний такой день. */
function callStamp(match: RegExpExecArray, today: string): Readonly<{ day: string; clock: string }> {
  const [, date, month, clock] = match;
  const day = [today.slice(0, 4), String(Number(today.slice(0, 4)) - 1)].map((year) => `${year}-${month}-${date}`).find((value) => value <= today) ?? today;
  return { day, clock };
}

/** «сегодня 14:20», «вчера 16:10», «26 декабря»: время важно, пока звонок свежий. */
function callMoment(match: RegExpExecArray, today: string): string {
  const { day, clock } = callStamp(match, today);
  return day >= shiftDay(today, -1) ? `${spokenDay(day, today)} ${clock}` : dayLabel(day);
}

/**
 * Когда клиент звонил в последний раз, мс; null — звонок не пропущенный. Срок задачи этого не говорит: повторный пропущенный его не
 * двигает (`telephony_task_merge`, 298), а «На завтра» двигает, хотя клиент не звонил.
 */
export function missedAt(description: string | null, now: Date): number | null {
  const text = description ?? "";
  const first = MISSED.exec(text);
  if (!first) return null;
  const { day, clock } = callStamp(LAST.exec(text) ?? first, dayInOrganizationTimezone(now));
  return Date.parse(`${day}T${clock}:00${PLATFORM_ORGANIZATION_UTC_OFFSET}`);
}

/** Почему надо позвонить — коротко. На какой день назначен звонок (договорённость, обещание), говорит срок строки (`taskWhen`). */
export function callReason(description: string | null, today: string): string | null {
  const text = description ?? "";
  const missed = MISSED.exec(text);
  if (missed) {
    const count = Number(MISSED_COUNT.exec(text)?.[1] ?? 1);
    if (count < 2) return `пропущенный звонок, ${callMoment(missed, today)}`;
    return `${count} ${plural(count, { one: "пропущенный звонок", few: "пропущенных звонка", many: "пропущенных звонков" })}, последний ${callMoment(LAST.exec(text) ?? missed, today)}`;
  }
  const unanswered = NO_ANSWER.exec(text);
  if (unanswered) {
    const count = Number(NO_ANSWER_COUNT.exec(text)?.[1] ?? 1);
    return `не дозвонились${count < 2 ? "" : ` ${count} ${plural(count, { one: "раз", few: "раза", many: "раз" })} подряд`}, ${callMoment(unanswered, today)}`;
  }
  const kind = callKind(text);
  return kind === "agreed" ? "договорились перезвонить" : kind === "promised" ? "автоответчик пообещал звонок" : null;
}

/** Чем занята строка — значок и его цвет. */
export type TaskSign = "call" | "lead" | "case" | "agent" | "task";

/** `href: null` — у клиента звонка нет открытого лида, карточки нет. */
export type TaskPerson = Readonly<{ name: string; href: string | null }>;

export type TaskWords = Readonly<{
  sign: TaskSign;
  /** О ком задача; null — ни о ком: тогда строку начинает само дело. */
  who: TaskPerson | null;
  what: string;
  /** Продолжение, когда строка начинается с дела: причина звонка или первая строка описания. */
  note: string | null;
  /** Кто поставил: «ИИ-агент «Закрыватель»» или имя; null — сам сотрудник либо автор не читается. */
  from: string | null;
  /** Необычное словами: «заблокирована», «срочно», «из чата», «дело закрыто». */
  marks: readonly TaskMark[];
}>;
export type TaskMark = Readonly<{ key: "blocked" | "urgent" | "chat" | "closed" | "cancelled"; label: string; warn: boolean }>;

function firstLine(description: string | null): string | null {
  return description?.split("\n").map((line) => line.trim()).find(Boolean) ?? null;
}

function taskMarks(task: QueueTask, call: boolean): readonly TaskMark[] {
  const marks: TaskMark[] = [];
  if (task.status === "blocked") marks.push({ key: "blocked", label: "заблокирована", warn: true });
  if (task.status === "cancelled") marks.push({ key: "cancelled", label: "отменена", warn: false });
  // Срочность звонков ставит телефония всем подряд: слово, одинаковое у каждой строки, ничего не говорит.
  if (task.priority === "urgent" && !call && task.status !== "done" && task.status !== "cancelled") marks.push({ key: "urgent", label: "срочно", warn: true });
  if (task.caseState === "closed") marks.push({ key: "closed", label: "дело закрыто", warn: false });
  if (task.fromChat) marks.push({ key: "chat", label: "из чата", warn: false });
  return marks;
}

export function taskWords(task: QueueTask, client: TaskPerson | null, now: Date): TaskWords {
  const today = dayInOrganizationTimezone(now);
  const agent = agentTask(task.title);
  const call = task.kind === "staff" && isCallTaskTitle(task.title);
  const who = task.kind === "case" && task.studentCaseId
    ? { name: task.studentDisplayName ?? "Студент без имени", href: `/profile?case=${encodeURIComponent(task.studentCaseId)}` }
    : client;
  const title = agent?.title ?? task.title;
  const reason = call ? callReason(task.description, today) ?? firstLine(task.description) : null;
  return {
    sign: call ? "call" : agent ? "agent" : task.kind === "case" ? "case" : client ? "lead" : "task",
    who,
    what: who && reason ? reason : title,
    note: who ? null : reason ?? firstLine(task.description),
    from: agent ? (agent.agent ? `ИИ-агент «${agent.agent}»` : "ИИ-агент")
      : task.creatorDisplayName !== null && task.creatorMembershipId !== task.assigneeMembershipId ? task.creatorDisplayName : null,
    marks: taskMarks(task, call),
  };
}

export type TaskWhen = Readonly<{ dateTime: string; word: DueWordView | null; text: string | null }>;

/**
 * Срок строки. Слово стопки в её строках не повторяется: в «На сегодня» остаётся час, в «Позже» — день и час. Пропущенный и недозвон
 * прошедший срок не повторяют: причина уже говорит, когда звонили; у договорённости и обещания назван день, на который они были. В
 * остальных стопках и в поиске — слово и час. null — сказать нечего.
 */
export function taskWhen(task: QueueTask, now: Date, pile: TaskPile | null): TaskWhen | null {
  const today = dayInOrganizationTimezone(now);
  if (pile === "done") {
    const day = dayInOrganizationTimezone(new Date(task.updatedAt));
    return { dateTime: task.updatedAt, word: null, text: spokenDay(day, today) };
  }
  const { day, minutes, overdue } = projectPlatformTaskDeadline(task.dueOn, task.dueAt, now);
  if (day === null) return null;
  const clock = minutes === null ? null : clockLabel(minutes);
  const when = (word: DueWordView | null, text: string | null): TaskWhen | null => (word || text ? { dateTime: task.dueAt ?? day, word, text } : null);
  const call = overdue && isCallTaskTitle(task.title) ? callKind(task.description) : null;
  if (call === "missed" || call === "unanswered") return null;
  if (call) return when(null, [spokenDay(day, today), day >= shiftDay(today, -1) ? clock : null].filter(Boolean).join(" "));
  // Срок пропущенного — крайний час, чтобы перезвонить (298); у остальных звонков это сам час звонка.
  if (pile === "calls" && !overdue) return when(null, clock === null ? null : `${callKind(task.description) === "missed" ? "до" : "в"} ${clock}`);
  if (pile === "today") return when(null, clock);
  if (pile === "later") {
    const date = day === shiftDay(today, 1) ? null : day <= shiftDay(today, 6) ? queueDayWithWeekday(day, today) : formatQueueDay(day, today);
    return when(null, [date, clock].filter(Boolean).join(", ") || null);
  }
  const near = day >= shiftDay(today, -1) && day <= shiftDay(today, 1);
  return when(dueWordOf(task, now, true), near ? clock : null);
}

/** Обзвон: почему звоним и когда — одним предложением. В списке это два столбца, а подряд «сегодня 15:46, до 16:01» не понять. */
export function callLine(task: QueueTask, words: TaskWords, now: Date): string {
  const reason = words.who ? words.what : words.note;
  const when = taskWhen(task, now, "calls");
  const due = [when?.word?.text, when?.text].filter(Boolean).join(" ");
  if (!reason || !due) return reason ?? due;
  const kind = callKind(task.description);
  if (kind === "missed" || kind === "unanswered") return `${reason}. Перезвонить ${due}`;
  return `${reason}${kind ? " " : ", "}${due}`;
}
