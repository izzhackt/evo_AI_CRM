"use client";

import { useRouter } from "next/navigation";

import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import type { QueueTask } from "@/lib/v3/task-queue";

import { QueueFieldPopover } from "../../queue/QueueFieldPopover";
import { useAnchoredPopover } from "../../queue/useAnchoredPopover";
import { completeTask } from "../TaskBulkActions";
import { useTaskTable } from "./TaskTableContext";

/** Задача по студенту завершается с результатом: поле открывается здесь же, у кнопки. `word` — кнопка словом («Задачи»), без него — отметка («Сегодня»). */
export function CaseComplete({ task, word }: Readonly<{ task: QueueTask; word?: string }>) {
  const { announce } = useTaskTable();
  const router = useRouter();
  const result = useAnchoredPopover("end");
  const trigger = { id: result.triggerId, popoverTarget: result.popoverId, style: result.triggerStyle, "aria-haspopup": "dialog" } as const;
  return (
    <>
      {word ? (
        <button type="button" {...trigger} aria-label={`${word}: ${task.title}`} data-task-complete="" className="v3-row-button t-label">{word}</button>
      ) : (
        <Button {...trigger} variant="ghost" size="icon" aria-label={`Завершить с результатом: ${task.title}`}><Icon name="circle-check" size={20} /></Button>
      )}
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
