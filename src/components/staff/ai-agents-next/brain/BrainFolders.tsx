"use client";

import { BookOpenIcon, FileTextIcon, GraduationCapIcon, LightbulbIcon, LockIcon, type LucideIcon } from "lucide-react";

import { IntentPrefetchLink } from "@/components/IntentPrefetchLink";
import { FolderPicture, type FolderTone } from "@/components/staff/blocks/FolderPicture";
import type { AiAgentKey } from "@/lib/ai-agents/contract";
import { cn } from "@/lib/utils";

import { BrainSwitch } from "./BrainSwitch";
import type { BrainFolder } from "./brain-rows";

const LOOK: Readonly<Record<BrainFolder["ref"], Readonly<{ tone: FolderTone; sign: LucideIcon }>>> = {
  files: { tone: "files", sign: FileTextIcon },
  knowledge: { tone: "knowledge", sign: BookOpenIcon },
  facts: { tone: "facts", sign: LightbulbIcon },
  catalog: { tone: "universities", sign: GraduationCapIcon },
};
const COLUMNS: Readonly<Record<number, string>> = { 3: "@3xl:grid-cols-3", 4: "@3xl:grid-cols-4" };

/** Папки агента в один ряд: нажатие открывает папку в списке ниже, переключатель на папке закрывает её от агента целиком. */
export function BrainFolders({ agentKey, folders, current, hrefOf }: Readonly<{
  agentKey: AiAgentKey;
  folders: readonly BrainFolder[];
  current: string;
  hrefOf: (folder: string) => string;
}>) {
  return (
    <nav aria-label="Папки агента">
      <ul className={cn("grid grid-cols-2 gap-3", COLUMNS[folders.length])}>
        {folders.map(({ ref, title, note, seen, toggle }) => {
          const { tone, sign } = LOOK[ref];
          return (
            <li key={ref} className="relative min-w-0">
              <IntentPrefetchLink
                href={hrefOf(ref)}
                scroll={false}
                aria-current={ref === current ? "true" : undefined}
                data-testid="v3-aia-brain-folder"
                data-folder={ref}
                className="v3-choice grid h-full min-w-0 gap-2 rounded-card border border-border p-3 hover:bg-surface-2"
              >
                <FolderPicture tone={seen ? tone : "closed"} sign={seen ? sign : LockIcon} open={ref === current} />
                <span className="min-w-0">
                  <span className={cn("block truncate t-item", seen ? "text-fg" : "text-fg-3")}>{title}</span>
                  <span className="block truncate t-meta font-normal text-fg-2">{note}</span>
                </span>
              </IntentPrefetchLink>
              <span className="absolute top-3 right-3"><BrainSwitch reader={agentKey} state={toggle} label={`Агент видит папку «${title}»`} what={`папку «${title}»`} /></span>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
