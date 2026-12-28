import { IntentPrefetchLink } from "@/components/IntentPrefetchLink";
import { FolderPicture } from "@/components/staff/blocks/FolderPicture";
import type { KnowledgeItem } from "@/lib/knowledge-library-contract";

import { knowledgeWhen } from "../knowledge-look";
import { folderLook } from "./folder-look";
import { itemHref } from "./LibraryColumns";
import type { KnowledgeHref } from "./library-model";
import { MaterialSign } from "./MaterialSign";

/** Последние изменённые материалы: вид, название, папка и когда. Строка открывает материал, папка — себя. */
export function RecentMaterials({ items, folderById, href, now }: Readonly<{
  items: readonly KnowledgeItem[];
  folderById: ReadonlyMap<string, KnowledgeItem>;
  href: KnowledgeHref;
  now: Date | null;
}>) {
  return (
    <ul aria-label="Недавно изменённые материалы" className="divide-y divide-border">
      {items.map((item) => {
        const folder = folderById.get(item.parent_id ?? "");
        return (
          <li key={item.id} data-testid="knowledge-recent" className="group relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 px-4 hover:bg-surface-2 @3xl/kb:grid-cols-[minmax(0,56fr)_minmax(0,26fr)_minmax(0,18fr)]">
            <IntentPrefetchLink href={itemHref(item, href)} className="flex min-h-12 min-w-0 items-center gap-3 t-body-compact font-medium text-fg after:absolute after:inset-0">
              <MaterialSign item={item} folderById={folderById} />
              <span className="truncate" title={item.title}>{item.title}</span>
            </IntentPrefetchLink>
            {folder
              ? <IntentPrefetchLink href={href({ area: folder.area, folder: folder.id })} className="relative hidden min-h-11 min-w-0 items-center gap-2 justify-self-start t-body-compact text-fg-2 underline-offset-4 hover:text-fg hover:underline @3xl/kb:flex">
                <FolderPicture tone={folderLook(folder, folderById).tone} size="sm" /><span className="truncate" title={folder.title}>{folder.title}</span>
              </IntentPrefetchLink>
              : <span className="hidden t-body-compact text-fg-3 @3xl/kb:block">Без папки</span>}
            <time dateTime={item.updated_at} className="text-right t-body-compact text-fg-2 tabular-nums">{now ? knowledgeWhen(item.updated_at, now) : null}</time>
          </li>
        );
      })}
    </ul>
  );
}
