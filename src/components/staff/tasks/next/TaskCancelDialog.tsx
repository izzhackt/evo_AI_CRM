"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent, type RefObject } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { changePlatformAdmissionsTaskAction } from "@/lib/platform-admissions-task-actions";
import { mutateStaffTaskAction } from "@/lib/platform-staff-task-actions";
import type { QueueTask } from "@/lib/v3/task-queue";

import { QUEUE_CONFIRM } from "../../queue/queue-buttons";
import { CASE_ERROR_COPY, STAFF_ERROR_COPY, caseChangeForm, staffCancelForm } from "../task-commands";
import { useTaskTable } from "./TaskTableContext";

const FAILED = "Не удалось отменить. Повторите.";

/**
 * «Отменить задачу» — для задачи, поставленной по ошибке. Удаления нет: прежняя команда меняет состояние на «отменена»
 * (у задачи по студенту — с причиной), а «Вернуть» в «Сделано» открывает её снова.
 */
export function TaskCancelDialog({ task, canComplete, open, onClose, returnFocus }: Readonly<{
  task: QueueTask;
  /** Может ли человек завершать эту задачу: от этого зависит, какой командой она отменяется. */
  canComplete: boolean;
  open: boolean;
  onClose: () => void;
  returnFocus: RefObject<HTMLButtonElement | null>;
}>) {
  const table = useTaskTable();
  const router = useRouter();
  const reasonId = useId();
  const reasonRef = useRef<HTMLInputElement>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const student = task.kind === "case";

  async function send(): Promise<{ status: string; copy: Readonly<Record<string, string>> }> {
    if (!student) {
      const state = await mutateStaffTaskAction({ status: "idle", requestId: crypto.randomUUID(), taskId: null, version: null }, staffCancelForm(task, canComplete));
      return { status: state.status, copy: STAFF_ERROR_COPY };
    }
    const { studentCaseId, studentVisible } = task;
    if (!studentCaseId || studentVisible === null) return { status: "invalid", copy: CASE_ERROR_COPY };
    const state = await changePlatformAdmissionsTaskAction({ status: "idle", requestId: crypto.randomUUID(), caseTaskId: null, version: null, changedAt: null },
      caseChangeForm({ ...task, studentCaseId, studentVisible }, { status: "cancelled", reason }));
    return { status: state.status, copy: CASE_ERROR_COPY };
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (student && !reason.trim()) { setError("Напишите причину отмены."); reasonRef.current?.focus(); return; }
    setPending(true); setError(null);
    try {
      const { status, copy } = await send();
      if (status === "saved") {
        table.announce(`Задача «${task.title}» отменена.`);
        onClose();
        router.refresh();
        return;
      }
      setError(copy[status] ?? FAILED);
      // Задачу успели изменить: перечитываем, чтобы повтор ушёл с её новой версией.
      if (status === "stale") router.refresh();
    } catch { setError(FAILED); }
    finally { setPending(false); }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !pending) { setError(null); onClose(); } }}>
      <DialogContent onCloseAutoFocus={(event) => { event.preventDefault(); returnFocus.current?.focus(); }}>
        <form onSubmit={submit} noValidate className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Отменить задачу?</DialogTitle>
            <DialogDescription className="grid gap-1">
              <span className="line-clamp-2 break-words" title={task.title}>«{task.title}»</span>
              <span>Задача уйдёт из открытых. Вернуть её {canComplete ? "можно" : "сможет исполнитель"} из «Сделано».{student ? " Если это следующий шаг дела, он тоже очистится." : null}</span>
            </DialogDescription>
          </DialogHeader>
          {student ? (
            <div className="grid gap-1.5">
              <Label htmlFor={reasonId}>Причина отмены</Label>
              <Input id={reasonId} ref={reasonRef} value={reason} onChange={(event) => { setReason(event.target.value); setError(null); }} maxLength={1000} disabled={pending}
                aria-required="true" aria-invalid={error && !reason.trim() ? true : undefined} aria-describedby={error ? `${reasonId}-error` : undefined} />
            </div>
          ) : null}
          {error ? <p id={`${reasonId}-error`} role="alert" className="t-body-compact text-danger">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>Не отменять</Button>
            <button type="submit" disabled={pending} className={QUEUE_CONFIRM}>{pending ? "Отменяем…" : "Отменить задачу"}</button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
