"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { changePlatformAdmissionsTaskAction } from "@/lib/platform-admissions-task-actions";
import { mutateStaffTaskAction } from "@/lib/platform-staff-task-actions";
import type { QueueTask } from "@/lib/v3/task-queue";

import { CASE_ERROR_COPY, REOPEN_REASON, STAFF_ERROR_COPY, caseChangeForm, staffEditForm, staffStatusForm, tomorrowDeadline } from "../task-commands";
import { useTaskTable } from "./TaskTableContext";

const RETRY = "Не удалось сохранить. Повторите.";

/**
 * Быстрые команды строки — те же, что у круга и пункта «Перенести на завтра» прежней строки: `mutate_staff_task`
 * status/edit (у задачи по студенту «Вернуть» — `change_case_task`) с версией строки, свой ключ запроса на каждое нажатие. Замок `busy` синхронный:
 * `pending` меняется только после рендера, и второй быстрый щелчок успел бы отправить команду ещё раз.
 * Отказ уходит в таблицу (`setError`) и называется под названием задачи. Ответ — сохранилось ли: обзвон идёт дальше только тогда.
 */
export function useTaskQuickCommands(task: QueueTask) {
  const table = useTaskTable();
  const router = useRouter();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);

  async function guarded<State extends Readonly<{ status: string }>>(
    send: () => Promise<State>, copy: Readonly<Record<string, string>>, saved: (state: State) => void,
  ): Promise<boolean> {
    if (busy.current) return false;
    busy.current = true;
    setPending(true);
    table.setError(task.key, null);
    try {
      const state = await send();
      if (state.status !== "saved") {
        table.setError(task.key, copy[state.status] ?? RETRY);
        // Задачу успели сменить без нас (телефония закрыла перезвон, правил коллега): страница перечитывает её сама.
        if (state.status === "stale") router.refresh();
        return false;
      }
      saved(state);
      return true;
    } catch {
      table.setError(task.key, RETRY);
      return false;
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const staff = (form: () => FormData) => () => mutateStaffTaskAction({ status: "idle", requestId: crypto.randomUUID(), taskId: null, version: null }, form());
  const reopened = () => {
    table.announce(`Задача «${task.title}» снова в работе.`);
    router.refresh();
  };

  return {
    pending,
    complete: () => guarded(staff(() => staffStatusForm(task, "done")), STAFF_ERROR_COPY, ({ version }) => {
      if (version) table.onCompleted(task, { task, version, previousStatus: task.status, expired: false });
      table.announce(`Задача «${task.title}» завершена.`);
    }),
    postponeToTomorrow: () => guarded(staff(() => staffEditForm(task, { deadline: tomorrowDeadline(task, new Date()) })), STAFF_ERROR_COPY, () => {
      table.announce(`Задача «${task.title}» перенесена на завтра.`);
      router.refresh();
    }),
    /** Закрытую — снова в работу. */
    reopen: () => {
      const { studentCaseId, studentVisible } = task;
      if (task.kind === "staff") return guarded(staff(() => staffStatusForm(task, "open")), STAFF_ERROR_COPY, reopened);
      if (!studentCaseId || studentVisible === null) return Promise.resolve(false);
      return guarded(() => changePlatformAdmissionsTaskAction(
        { status: "idle", requestId: crypto.randomUUID(), caseTaskId: null, version: null, changedAt: null },
        caseChangeForm({ ...task, studentCaseId, studentVisible }, { status: "open", reason: REOPEN_REASON }),
      ), CASE_ERROR_COPY, reopened);
    },
  };
}
