import type { ComponentProps } from "react";

import { EmptyState, PageShell, WidgetCard } from "@/components/kit";
import type { DialOptions } from "@/lib/v3/telephony-dial";
import type { PileAccess, TaskBoard, TaskPile } from "@/lib/v3/task-piles";
import type { TaskQueueWindow } from "@/lib/v3/task-queue";

import type { TaskRowPermissions } from "../TaskQueueRow";
import { NewTaskButton } from "./NewTaskButton";
import { TaskBoardPage } from "./TaskBoardPage";
import { TaskLeadCards, type TaskLeadCardData, type TaskMessageCard } from "./TaskSourceCards";
import type { TaskSheetData } from "./task-sheet-data";
import type { TaskLead } from "./task-table-model";

export type TasksNextProps = Readonly<{
  /** Открытые задачи вкладки и, на «Сделано», закрытые. */
  board: TaskBoard;
  /** Клиенты рабочих задач по ключу строки. */
  clients: Readonly<Record<string, TaskLead>>;
  /** false — клиентов удалось прочитать не у всех задач. */
  clientsRead: boolean;
  dial: DialOptions | null;
  access: PileAccess;
  teamView: boolean;
  /** Стопка из прежнего адреса (`?due=`, `?type=case`); null — ближайшее дело. */
  initialPile: TaskPile | null;
  initialQuery: string;
  window: TaskQueueWindow;
  day: string;
  nowIso: string;
  composer: ComponentProps<typeof NewTaskButton>["composer"];
  composerKey: string;
  canCreate: boolean;
  urlIntent: string | null;
  permissions: TaskRowPermissions;
  sheet: TaskSheetData | null;
  moveOpen: boolean;
  /** Адрес назвал задачу, которой нет или которую этому человеку не открыть. */
  taskUnavailable?: boolean;
  sourceMessage: ComponentProps<typeof TaskMessageCard>["message"] | null;
  sourceLead: TaskLeadCardData | null;
  leadTasks: ComponentProps<typeof TaskLeadCards>["links"];
}>;

/** «Задачи»: страница одного лида (`?lead=`), доска стопок или — без права смотреть задачи — прямой ответ об этом. */
export function TasksNext(props: TasksNextProps) {
  if (props.sourceLead) {
    return (
      <PageShell title="Задачи" testId="v3-tasks-next">
        <TaskLeadCards lead={props.sourceLead} links={props.leadTasks} composer={props.composer} urlIntent={props.urlIntent} />
      </PageShell>
    );
  }
  if (props.access.staffTasks || props.access.caseTasks) return <TaskBoardPage {...props} />;
  return (
    <PageShell title="Задачи" testId="v3-tasks-next" actions={<NewTaskButton key={props.composerKey} composer={props.composer} urlIntent={props.urlIntent} showButton={props.canCreate} />}>
      <WidgetCard>
        <div role="status">
          <EmptyState title="В вашей роли нет права на просмотр задач." description={props.canCreate ? "Новую задачу можно создать кнопкой выше." : undefined} />
        </div>
      </WidgetCard>
    </PageShell>
  );
}
