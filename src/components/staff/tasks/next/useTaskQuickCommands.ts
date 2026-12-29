"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { mutateStaffTaskAction } from "@/lib/platform-staff-task-actions";
import type { QueueTask } from "@/lib/v3/task-queue";

import { STAFF_ERROR_COPY, staffEditForm, staffStatusForm, tomorrowDeadline } from "../task-commands";
import { useTaskTable } from "./TaskTableContext";

const RETRY = "Не удалось сохранить. Повторите.";

/**
 * Быстрые команды строки рабочей задачи — те же, что у круга и пункта «Перенести на завтра» прежней строки:
 * `mutate_staff_task` status/edit с версией строки, свой ключ запроса на каждое нажатие. Замок `busy` синхронный:
 * `pending` меняется только после рендера, и второй быстрый щелчок успел бы отправить команду ещё раз.
 * Отказ уходит в таблицу (`setError`) и называется под названием задачи. Ответ — сохранилось ли: обзвон идёт дальше только тогда.
 */
export function useTaskQuickCommands(task: QueueTask) {
  const table = useTaskTable();
  const router = useRouter();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);

  async function guarded(form: () => FormData, saved: (version: string | null) => void): Promise<boolean> {
    if (busy.current) return false;
    busy.current = true;
    setPending(true);
    table.setError(task.key, null);
    try {
      const state = await mutateStaffTaskAction({ status: "idle", requestId: crypto.randomUUID(), taskId: null, version: null }, form());
      if (state.status !== "saved") {
        table.setError(task.key, STAFF_ERROR_COPY[state.status] ?? RETRY);
        // Задачу успели сменить без нас (телефония закрыла перезвон, правил коллега): страница перечитывает её сама.
        if (state.status === "stale") router.refresh();
        return false;
      }
      saved(state.version);
      return true;
    } catch {
      table.setError(task.key, RETRY);
      return false;
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return {
    pending,
    complete: () => guarded(() => staffStatusForm(task, "done"), (version) => {
      if (version) table.onCompleted(task, { task, version, previousStatus: task.status, expired: false });
      table.announce(`Задача «${task.title}» завершена.`);
    }),
    postponeToTomorrow: () => guarded(() => staffEditForm(task, { deadline: tomorrowDeadline(task, new Date()) }), () => {
      table.announce(`Задача «${task.title}» перенесена на завтра.`);
      router.refresh();
    }),
    /** Закрытую — снова в работу: та же команда, которой работает «Отменить». */
    reopen: () => guarded(() => staffStatusForm(task, "open"), () => {
      table.announce(`Задача «${task.title}» снова в работе.`);
      router.refresh();
    }),
  };
}
