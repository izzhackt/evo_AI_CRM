"use client";

import Link from "next/link";
import { useRef } from "react";

import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import type { QueueTask } from "@/lib/v3/task-queue";
import { callLine, taskWords } from "@/lib/v3/task-words";

import { singleClick } from "../../queue/single-click";
import { DialButton } from "../../telephony/DialButton";
import { taskRowAbilities } from "../TaskQueueRow";
import { useTaskTable } from "./TaskTableContext";
import type { TaskLead } from "./task-table-model";
import type { CallOutcome } from "./useCallRun";
import { useStartHere } from "./useStartHere";
import { useTaskQuickCommands } from "./useTaskQuickCommands";

/** Один клиент обзвона крупно: кто, номер, почему звоним и что дальше. Следующий открывается, только когда ответ сохранился. */
export function CallRunCard({ task, client, onNext }: Readonly<{ task: QueueTask; client: TaskLead | null; onNext: (key: string, outcome: CallOutcome) => void }>) {
  const table = useTaskTable();
  const commands = useTaskQuickCommands(task);
  const name = useRef<HTMLHeadingElement>(null);
  const now = new Date(table.nowIso);
  const words = taskWords(task, client, now);
  const can = taskRowAbilities(task, table.permissions, true, now);
  const dial = client && table.dial?.status === "ready" ? table.dial : null;
  const error = table.errors[task.key];
  useStartHere(name);
  const save = async (command: () => Promise<boolean>, outcome: CallOutcome) => { if (await command()) onNext(task.key, outcome); };
  // Пока команда сохраняется, кнопка не «disabled», а `aria-disabled`: фокус остаётся на ней и после отказа.
  const press = (act: () => void) => ({ "aria-disabled": commands.pending || undefined, className: "aria-disabled:bg-surface-2 aria-disabled:text-fg-3", onClick: singleClick(() => { if (!commands.pending) act(); }) });
  return (
    <div className="grid gap-5">
      <div className="grid gap-1">
        <h3 ref={name} tabIndex={-1} className="v3-call-name break-words text-fg">{words.who?.name ?? words.what}</h3>
        {client?.phone ? <p className="t-section tabular-nums text-fg">{client.phone}</p> : null}
        <p className="t-body text-fg-2">{callLine(task, words, now)}</p>
        {words.who ? null : <p className="t-body-compact text-fg-2">Клиент не записан: откройте задачу, номер может быть в описании.</p>}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {dial && client?.leadId ? <DialButton leadId={client.leadId} mapped={dial.mapped} look="call" subject={client.name} /> : null}
        <Button variant="link" asChild>
          <Link href={client?.href ?? table.panelHref(task)} target="_blank">{client?.href ? "Карточка клиента" : "Открыть задачу"}<Icon name="external-link" size={16} aria-hidden="true" /></Link>
        </Button>
      </div>
      <div className="flex flex-wrap gap-2 border-t border-border pt-4">
        {can.complete ? <Button variant="outline" {...press(() => void save(commands.complete, "done"))}><Icon name="check" size={18} />Готово, дальше</Button> : null}
        {can.postpone ? <Button variant="outline" {...press(() => void save(commands.postponeToTomorrow, "moved"))}><Icon name="clock" size={18} />На завтра</Button> : null}
        <Button variant="ghost" {...press(() => onNext(task.key, "skipped"))}>Пропустить</Button>
      </div>
      {error ? <p role="alert" className="t-body-compact text-danger">{error}</p> : null}
    </div>
  );
}
