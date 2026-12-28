"use client";

import { useRef } from "react";
import { ArchiveIcon, ArchiveRestoreIcon, BriefcaseIcon, DownloadIcon, EllipsisIcon, FolderInputIcon, PencilIcon, Trash2Icon, UndoIcon, type LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { KnowledgeItem } from "@/lib/knowledge-library-contract";

import { ACT_NAMES, actsFor, type KnowledgeAct } from "./library-actions";
import type { KnowledgeActions } from "./useKnowledgeActions";
import type { KnowledgeData } from "./useKnowledgeData";

const SIGNS: Readonly<Record<KnowledgeAct, LucideIcon>> = {
  restore: UndoIcon, unarchive: ArchiveRestoreIcon, rename: PencilIcon, move: FolderInputIcon, assign: BriefcaseIcon, export: DownloadIcon, archive: ArchiveIcon, trash: Trash2Icon,
};

/** «⋯» с действиями: у плитки и строки — над ними самими, в строке выбранного (`only`) — остальное над всем выбранным. Правила одни (`actsFor`). */
export function ItemMenu({ items, label, only, data, actions, variant = "ghost", testId }: Readonly<{
  items: readonly KnowledgeItem[];
  label: string;
  only?: (act: KnowledgeAct) => boolean;
  data: KnowledgeData;
  actions: KnowledgeActions;
  variant?: "ghost" | "outline";
  testId?: string;
}>) {
  const trigger = useRef<HTMLButtonElement>(null);
  const acts = actsFor(items, data.listView).filter((act) => only?.(act) ?? true);
  if (acts.length === 0) return null;
  // Привязка к делу сверяет папки: пока они перечитываются, она ждёт.
  const waits = (act: KnowledgeAct) => actions.busy || (act === "assign" && data.folderRevision !== data.refresh);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild><Button ref={trigger} variant={variant} size="icon" aria-label={label} data-testid={testId}><EllipsisIcon aria-hidden="true" /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {acts.map((act) => {
          const Sign = SIGNS[act];
          return <DropdownMenuItem key={act} disabled={waits(act)} onSelect={() => actions.act(act, items, trigger.current)}><Sign aria-hidden="true" />{ACT_NAMES[act]}</DropdownMenuItem>;
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
