import { IntentPrefetchLink } from "@/components/IntentPrefetchLink";
import { FolderPicture } from "@/components/staff/blocks/FolderPicture";
import { cn } from "@/lib/utils";

import type { FolderLook } from "./folder-look";

/** Отметка и «⋯» плитки: видны под указателем, в фокусе клавиатуры, при открытом меню, на сенсорном экране и пока что-то выбрано; клавиатуре доступны всегда. */
const TOOL = "sr-only group-hover/tile:not-sr-only group-focus-within/tile:not-sr-only group-has-data-[state=open]/tile:not-sr-only pointer-coarse:not-sr-only";

/** Большая папка: рисунок, имя и сколько в ней лежит. Нажатие открывает её; отметка и «⋯» по углам — у папок, которыми можно управлять. */
export function FolderTile({ href, title, note, look, picking = false, chosen = false, check, menu }: Readonly<{
  href: string;
  title: string;
  /** null — число ещё читается: место под него держится. */
  note: string | null;
  look: FolderLook;
  picking?: boolean;
  chosen?: boolean;
  check?: React.ReactNode;
  menu?: React.ReactNode;
}>) {
  const tool = picking ? undefined : TOOL;
  return (
    <li className="group/tile relative min-w-0" data-testid="knowledge-folder">
      {check ? <span className="absolute top-3 left-3 z-10"><span className={tool}>{check}</span></span> : null}
      <IntentPrefetchLink href={href} className={cn("grid h-full content-start justify-items-center gap-2 rounded-card px-2 py-3 text-center text-fg focus-visible:-outline-offset-2!", chosen ? "bg-accent-weak" : "hover:bg-bg")}>
        <FolderPicture tone={look.tone} sign={look.sign} size="lg" />
        <span className="w-full min-w-0">
          <span className="line-clamp-2 t-item [overflow-wrap:anywhere]" title={title}>{title}</span>
          <span className="block min-h-4 t-meta text-fg-2 tabular-nums">{note}</span>
        </span>
      </IntentPrefetchLink>
      {menu ? <span className="absolute top-0 right-0 z-10"><span className={tool}>{menu}</span></span> : null}
    </li>
  );
}
