"use client";

import Link from "next/link";

import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { taskIsOpen, type QueueTask } from "@/lib/v3/task-queue";

import { taskRowAbilities } from "../TaskQueueRow";
import { useTaskTable } from "./TaskTableContext";
import { useTaskQuickCommands } from "./useTaskQuickCommands";

/**
 * «⋯» строки: «Перенести на завтра» рабочей задачи — сразу; «Передать…» и перенос задачи по студенту (нужна причина) — в панели задачи
 * с раскрытым разделом. `links` — куда ещё можно уйти со строки; без них меню без команд не рисуется.
 */
export function TaskMenu({ task, links = [] }: Readonly<{ task: QueueTask; links?: readonly Readonly<{ label: string; href: string }>[] }>) {
  const table = useTaskTable();
  const commands = useTaskQuickCommands(task);
  const can = taskRowAbilities(task, table.permissions, table.open && taskIsOpen(task.status), new Date(table.nowIso));
  const staff = task.kind === "staff";
  if (!can.postpone && !can.transfer && links.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Действия: ${task.title}`}><Icon name="more-horizontal" size={20} /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {staff && can.postpone ? (
          <DropdownMenuItem disabled={commands.pending} onSelect={() => void commands.postponeToTomorrow()}>Перенести на завтра</DropdownMenuItem>
        ) : null}
        {(staff ? can.transfer : can.postpone || can.transfer) ? (
          <DropdownMenuItem asChild>
            <Link href={table.panelHref(task, true)} scroll={false}>{staff ? "Передать…" : "Перенести или передать…"}</Link>
          </DropdownMenuItem>
        ) : null}
        {links.map((link) => <DropdownMenuItem key={link.href} asChild><Link href={link.href} scroll={false}>{link.label}</Link></DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
