"use client";

import Link from "next/link";
import { useRef, useState } from "react";

import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { taskIsOpen, type QueueTask } from "@/lib/v3/task-queue";

import { taskRowAbilities } from "../TaskQueueRow";
import { TaskCancelDialog } from "./TaskCancelDialog";
import { useTaskTable } from "./TaskTableContext";
import { useTaskQuickCommands } from "./useTaskQuickCommands";

/**
 * «⋯» строки: «Перенести на завтра» рабочей задачи — сразу; «Передать…» и перенос задачи по студенту (нужна причина) — в панели задачи
 * с раскрытым разделом; «Отменить задачу» — с подтверждением. `links` — куда ещё можно уйти со строки; без них меню без команд не рисуется.
 */
export function TaskMenu({ task, links = [] }: Readonly<{ task: QueueTask; links?: readonly Readonly<{ label: string; href: string }>[] }>) {
  const table = useTaskTable();
  const commands = useTaskQuickCommands(task);
  const can = taskRowAbilities(task, table.permissions, table.open && taskIsOpen(task.status), new Date(table.nowIso));
  const staff = task.kind === "staff";
  const cancel = can.complete || can.edit;
  const trigger = useRef<HTMLButtonElement>(null);
  // Окно открывается, когда меню уже закрылось: иначе они спорят за фокус.
  const asked = useRef(false);
  const [cancelling, setCancelling] = useState(false);
  const moves = can.postpone || can.transfer;
  if (!moves && !cancel && links.length === 0) return null;
  return (
    <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} variant="ghost" size="icon" aria-label={`Действия: ${task.title}`}><Icon name="more-horizontal" size={20} /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56" onCloseAutoFocus={(event) => {
        if (!asked.current) return;
        asked.current = false;
        event.preventDefault();
        setCancelling(true);
      }}>
        {staff && can.postpone ? (
          <DropdownMenuItem disabled={commands.pending} onSelect={() => void commands.postponeToTomorrow()}>Перенести на завтра</DropdownMenuItem>
        ) : null}
        {(staff ? can.transfer : can.postpone || can.transfer) ? (
          <DropdownMenuItem asChild>
            <Link href={table.panelHref(task, true)} scroll={false}>{staff ? "Передать…" : "Перенести или передать…"}</Link>
          </DropdownMenuItem>
        ) : null}
        {links.map((link) => <DropdownMenuItem key={link.href} asChild><Link href={link.href} scroll={false}>{link.label}</Link></DropdownMenuItem>)}
        {cancel ? (
          <>
            {moves || links.length ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem onSelect={() => { asked.current = true; }}>Отменить задачу</DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
    {cancel ? <TaskCancelDialog task={task} canComplete={can.complete} open={cancelling} onClose={() => setCancelling(false)} returnFocus={trigger} /> : null}
    </>
  );
}
