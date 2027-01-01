import type { CoverageDeadline } from "@/lib/platform-case-coverage-contract";

import { DueWord } from "../blocks/DueWord";
import { dueWordOf } from "../queue/due-bucket";
import { coverageDue } from "./students-coverage-view";

/**
 * Срок замещения моноширинными цифрами — тем же форматом, что колонка «Срок». `markPast` — срок открытой задачи:
 * прошедший назван проблемой — красным и словом «прошёл» или «прошёл N дн», по тому же правилу, что в «Задачах»
 * (`dueWordOf`). `nowIso` — часы сервера: с ними прошедшим считается и сегодняшний срок со временем, без них — только
 * день раньше сегодняшнего (Бишкек).
 */
export function CoverageDueTime({ value, today, nowIso, markPast = false }: Readonly<{ value: CoverageDeadline | null; today: string; nowIso?: string; markPast?: boolean }>) {
  const due = coverageDue(value, today);
  if (!due) return <>Без срока</>;
  const word = markPast && value ? dueWordOf({ dueOn: value.due_on, dueAt: value.due_at }, new Date(nowIso ?? `${today}T00:00:00+06:00`)) : null;
  const past = word?.tone === "overdue" ? word : null;
  const time = <time dateTime={due.dateTime} className="whitespace-nowrap font-mono tabular-nums">{due.text}</time>;
  return (
    <>
      {past ? <span className="text-danger">{time}</span> : time}
      {due.timed ? " · Бишкек" : null}
      {past ? <> <DueWord view={past} /></> : null}
    </>
  );
}
