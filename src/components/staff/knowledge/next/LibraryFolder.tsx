"use client";

import { useRef } from "react";
import { FileTextIcon, ListTreeIcon, LockIcon, UploadIcon } from "lucide-react";

import { EmptyState } from "@/components/kit";
import { FolderPicture } from "@/components/staff/blocks/FolderPicture";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { KnowledgeItem } from "@/lib/knowledge-library-contract";

import { KnowledgeDossiers } from "../KnowledgeDossiers";
import { AREA_LOOK, folderLook } from "./folder-look";
import { FolderGrid } from "./FolderGrid";
import { buildCrumbs, foldersIn, insideWords } from "./library-model";
import { LibraryCrumbs } from "./LibraryCrumbs";
import { LibraryStates } from "./LibraryStates";
import { LibraryTable } from "./LibraryTable";
import { ReadFailed } from "./ReadFailed";
import type { KnowledgeActions } from "./useKnowledgeActions";
import type { KnowledgeData } from "./useKnowledgeData";

/**
 * Открытая папка или корень раздела: путь, вложенные папки плитками и под ними материалы — одной карточкой. В пустой папке — что с ней
 * сделать. В корне клиентской базы ниже стоят дела клиентов.
 */
export function LibraryFolder({ data, actions, folderById, onPickFiles, onSecret }: Readonly<{
  data: KnowledgeData;
  actions: KnowledgeActions;
  folderById: ReadonlyMap<string, KnowledgeItem>;
  onPickFiles: () => void;
  onSecret: () => void;
}>) {
  const treeButton = useRef<HTMLButtonElement>(null);
  const pageButton = useRef<HTMLButtonElement>(null);
  const { area, parentId, folders, folderRevision, home, rows, shown, error, page } = data;
  const folder = folderById.get(parentId ?? "");
  const inner = foldersIn(folders, area, parentId);
  const look = folder ? folderLook(folder, folderById) : area === "internal" ? null : AREA_LOOK[area];
  const materials = home ? (parentId ? home.folders[parentId] ?? 0 : home.areas[area].materials) : null;
  // Чтение закончено, а этой папки среди живых нет: её убрали в архив или в корзину.
  const gone = Boolean(parentId) && folderRevision === data.refresh && !folder;
  const empty = shown && !error && rows.length === 0 && !page?.hasMore;
  const list = gone
    ? <EmptyState title="Этой папки больше нет среди открытых" description="Её переместили в архив или в корзину: вернуть папку можно там." action={<LibraryStates data={data} />} />
    : (
      <>
        {data.folderError ? <ReadFailed text="Папки не загрузились." onRetry={data.retryFolders} /> : inner.length ? <FolderGrid key={parentId} data={data} actions={actions} folders={inner} folderById={folderById} label="Вложенные папки" /> : null}
        {empty && inner.length ? null : empty ? (
          <EmptyState
            title="Здесь пока пусто"
            action={area === "secrets" ? <Button variant="outline" onClick={onSecret}><LockIcon aria-hidden="true" />Новый доступ</Button> : (
              <div className="flex flex-wrap justify-center gap-2">
                <Button variant="outline" disabled={actions.busy} onClick={onPickFiles}><UploadIcon aria-hidden="true" />Загрузить файлы</Button>
                <Button ref={pageButton} variant="outline" onClick={() => actions.create("page", pageButton.current)}><FileTextIcon aria-hidden="true" />Новая страница</Button>
              </div>
            )}
          />
        ) : <LibraryTable data={data} actions={actions} folderById={folderById} divided={inner.length > 0} />}
      </>
    );
  return (
    <>
      <LibraryCrumbs crumbs={buildCrumbs(area, parentId, "list", folders, data.href)} sign={look ? <FolderPicture tone={look.tone} size="sm" open /> : null} note={gone || materials === null ? null : insideWords(materials, area)}>
        {parentId ? null : <LibraryStates data={data} />}
        <Button ref={treeButton} variant="ghost" aria-haspopup="dialog" data-testid="knowledge-tree-open" onClick={() => actions.windows.open("tree", treeButton.current)}><ListTreeIcon aria-hidden="true" />Все папки</Button>
      </LibraryCrumbs>
      <Card className="px-3">{list}</Card>
      {area === "clients" && !parentId ? <Card className="px-5"><KnowledgeDossiers key="directory" search="" /></Card> : null}
    </>
  );
}
