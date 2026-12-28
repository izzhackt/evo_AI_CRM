import { FileTextIcon, LockIcon } from "lucide-react";

import { FolderPicture } from "@/components/staff/blocks/FolderPicture";
import type { KnowledgeItem } from "@/lib/knowledge-library-contract";

import { folderLook } from "./folder-look";
import { fileTag, KIND_NAMES } from "./library-model";

/** Вид записи перед названием: папка своего цвета, тип файла («PDF»), знак страницы или доступа; у знаков слово — для читалки. */
export function MaterialSign({ item, folderById }: Readonly<{ item: KnowledgeItem; folderById: ReadonlyMap<string, KnowledgeItem> }>) {
  if (item.kind === "folder") {
    return <span className="grid w-11 shrink-0 place-items-center"><FolderPicture tone={folderLook(item, folderById).tone} size="sm" /><span className="sr-only">{KIND_NAMES.folder}</span></span>;
  }
  const Sign = item.kind === "secret" ? LockIcon : FileTextIcon;
  return (
    <span className="grid h-6 w-11 shrink-0 place-items-center rounded-nav bg-bg t-meta text-fg-2">
      {item.kind === "file" ? fileTag(item.title) : <><Sign className="size-4" aria-hidden="true" /><span className="sr-only">{KIND_NAMES[item.kind]}</span></>}
    </span>
  );
}
