"use client";

import type { ReactNode } from "react";

import type { TaskPile } from "@/lib/v3/task-piles";
import type { QueueTask } from "@/lib/v3/task-queue";

import { QUEUE_QUIET_LINK } from "../../queue/QueueStates";
import { TaskLine } from "./TaskLine";
import type { TaskLead } from "./task-table-model";

export type TaskListGroup = Readonly<{ key: string; label: string | null; rows: readonly QueueTask[] }>;

/**
 * Задачи открытой стопки одной белой панелью. Колонки (значок, кто, что, срок, человек, кнопки) — общие у всех строк и групп: ширину
 * держит сетка панели, а не каждая строка сама. Первые строки и «Показать ещё» — страница не вырастает в простыню.
 */
export function TaskList({ groups, clients, pile, showAssignee, hidden, onMore, footer }: Readonly<{
  groups: readonly TaskListGroup[];
  clients: Readonly<Record<string, TaskLead>>;
  pile: TaskPile | null;
  showAssignee: boolean;
  /** Сколько прочитанных строк ещё не показано. */
  hidden: number;
  onMore: () => void;
  footer?: ReactNode;
}>) {
  return (
    <div className="v3-soft-card min-w-0 overflow-hidden" data-queue-list="" data-testid="task-list">
      <div className="@3xl:grid @3xl:grid-cols-[auto_minmax(0,17.5rem)_minmax(0,1fr)_auto_auto_auto]">
        {groups.map((group, index) => (
          <section key={group.key} aria-label={group.label ?? undefined} className="@3xl:col-span-full @3xl:grid @3xl:grid-cols-subgrid">
            {group.label ? <h3 className={`px-5 pb-1.5 t-label text-fg-2 @3xl:col-span-full ${index === 0 ? "pt-4" : "border-t border-border pt-5"}`}>{group.label}</h3> : null}
            <ul className="@3xl:col-span-full @3xl:grid @3xl:grid-cols-subgrid">
              {group.rows.map((task) => <TaskLine key={task.key} task={task} client={clients[task.key] ?? null} pile={pile} showAssignee={showAssignee} />)}
            </ul>
          </section>
        ))}
      </div>
      {hidden > 0 ? (
        <div className="flex min-h-12 items-center border-t border-border px-5 tabular-nums">
          <button type="button" data-task-more="" onClick={onMore} className={QUEUE_QUIET_LINK}>{`Показать ещё ${hidden}`}</button>
        </div>
      ) : footer ? <div className="flex min-h-12 flex-wrap items-center gap-x-3 border-t border-border px-5 t-body-compact text-fg-2">{footer}</div> : null}
    </div>
  );
}
