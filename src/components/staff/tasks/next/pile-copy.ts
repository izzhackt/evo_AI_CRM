import type { TaskSign } from "@/lib/v3/task-words";
import type { TaskPile } from "@/lib/v3/task-piles";

export type PileTone = "green" | "danger" | "orange" | "grey" | "violet" | "blue" | "teal";

/** Слова и цвет стопок «Задач». Тон — тот же, что у папок «Базы знаний»; рядом с цветом всегда есть название. */
export const PILE_COPY: Readonly<Record<TaskPile, Readonly<{ title: string; hint: string; tone: PileTone; empty: string }>>> = {
  calls: { title: "Перезвонить", hint: "ждут звонка", tone: "green", empty: "Звонить некому: пропущенных и недозвонов нет." },
  overdue: { title: "Просрочено", hint: "срок прошёл", tone: "danger", empty: "Просроченных задач нет." },
  today: { title: "На сегодня", hint: "остальные дела", tone: "orange", empty: "На сегодня задач нет." },
  later: { title: "Позже", hint: "завтра и дальше", tone: "grey", empty: "На потом ничего не отложено." },
  leads: { title: "По лидам", hint: "продажи", tone: "violet", empty: "Задач по лидам нет." },
  cases: { title: "По студентам", hint: "поступление", tone: "blue", empty: "Задач по студентам нет." },
  assigned: { title: "Поручили мне", hint: "от коллег", tone: "teal", empty: "Поручений от коллег нет." },
  done: { title: "Сделано", hint: "закрытые задачи", tone: "grey", empty: "Закрытых задач пока нет." },
};

/** Значок строки того же цвета, что стопка, где лежат такие задачи. */
export const SIGN_TONE: Readonly<Record<TaskSign, PileTone>> = { call: "green", lead: "violet", case: "blue", agent: "teal", task: "grey" };
