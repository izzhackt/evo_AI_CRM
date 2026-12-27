"use client";

import { useRouter } from "next/navigation";

import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import type { QueueTask } from "@/lib/v3/task-queue";
import type { TodayTaskLead } from "@/lib/v3/today-view";

import { QueueFieldPopover } from "../queue/QueueFieldPopover";
import { useAnchoredPopover } from "../queue/useAnchoredPopover";
import { completeTask } from "../tasks/TaskBulkActions";
import { TaskCompleteControl } from "../tasks/next/TaskCompleteControl";
import { TaskActionsCell } from "../tasks/next/TaskRowCells";
import { useTaskTable } from "../tasks/next/TaskTableContext";
import { DialButton } from "../telephony/DialButton";

/** Задача по студенту завершается с результатом: поле открывается здесь же, у отметки. */
function CaseComplete({ task }: Readonly<{ task: QueueTask }>) {
  const { announce } = useTaskTable();
  const router = useRouter();
  const result = useAnchoredPopover("end");
  return (
    <>
      <Button id={result.triggerId} variant="ghost" size="icon" popoverTarget={result.popoverId} style={result.triggerStyle} aria-haspopup="dialog" aria-label={`Завершить с результатом: ${task.title}`}>
        <Icon name="circle-check" size={20} />
      </Button>
      <QueueFieldPopover
        popover={{ id: result.popoverId, style: result.popoverStyle }}
        label="Результат"
        placeholder="Что сделано"
        submitLabel="Завершить"
        emptyError="Напишите результат: без него задача по студенту не завершается."
        onSubmit={async (value) => {
          const { error } = await completeTask(task, value, crypto.randomUUID());
          if (error) return error;
          announce(`Задача «${task.title}» завершена.`);
          router.refresh();
          return null;
        }}
      />
    </>
  );
}

/** Действия строки под мышкой и с клавиатуры — те же, что в «Задачах»: завершить, позвонить, «⋯». У лида — только позвонить. */
export function TodayLineActions({ task, lead, dialLeadId, name, complete }: Readonly<{
  task: QueueTask | null;
  lead: TodayTaskLead | null;
  /** Кому звонить у строки без задачи; null — набор закрыт или номера нет. */
  dialLeadId: string | null;
  name: string;
  /** Может ли смотрящий завершить эту задачу (`taskRowAbilities`). */
  complete: boolean;
}>) {
  const { dial } = useTaskTable();
  if (!task) return dialLeadId && dial?.status === "ready" ? <DialButton leadId={dialLeadId} mapped={dial.mapped} variant="row" subject={name} sharedHint /> : null;
  const row = { key: task.key, task, lead, dueSort: 0, search: "" };
  return (
    <>
      {!complete ? null : task.kind === "case" ? <CaseComplete task={task} /> : <TaskCompleteControl row={row} />}
      <TaskActionsCell row={row} />
    </>
  );
}
