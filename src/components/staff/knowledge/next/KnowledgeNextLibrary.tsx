"use client";

import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";

import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

import { KnowledgeDossiers } from "../KnowledgeDossiers";
import { KnowledgeEditor } from "../KnowledgeEditor";
import { KnowledgeSecret } from "../KnowledgeSecret";
import { KnowledgeFrame } from "./KnowledgeFrame";
import { LibraryDock } from "./LibraryDock";
import { LibraryFolder } from "./LibraryFolder";
import { LibraryHome } from "./LibraryHome";
import { LibraryFound, LibraryState } from "./LibraryLists";
import { LibraryOverlays } from "./LibraryOverlays";
import { LibraryActions, LibrarySearch } from "./LibraryToolbar";
import { ReadFailed } from "./ReadFailed";
import { useKnowledgeActions } from "./useKnowledgeActions";
import { useKnowledgeData } from "./useKnowledgeData";

const SHEET = "min-w-0 rounded-card border border-border bg-surface text-fg";

/**
 * «Материалы» базы знаний: главная с папками и недавним, открытая папка, состояния, поиск и открытый материал — по адресу. Чтения и команды —
 * прежние `/api/v3/knowledge/*` (`expectedVersion`, `requestId`); редактор страницы, доступы, досье, выгрузка и перенос — прежние части
 * внутри новой рамки.
 */
export function KnowledgeNextLibrary({ commandScope }: Readonly<{ commandScope: string }>) {
  const router = useRouter();
  const data = useKnowledgeData();
  const actions = useKnowledgeActions(data, commandScope);
  const fileRef = useRef<HTMLInputElement>(null);
  const directoryRef = useRef<HTMLInputElement>(null);
  const [newSecret, setNewSecret] = useState(false);
  const [importRunning, setImportRunning] = useState(false);
  const { folders, itemId, selectedItem, itemError, parentId, params } = data;
  const folderById = useMemo(() => new Map(folders.map((folder) => [folder.id, folder] as const)), [folders]);
  const item = itemId && selectedItem?.id === itemId ? selectedItem : null;
  const opened = Boolean(itemId) || newSecret;
  const place = { data, actions, folderById };
  const pickFiles = () => fileRef.current?.click();
  const openSecret = () => setNewSecret(true);

  let body: React.ReactNode;
  if (newSecret || item?.kind === "secret") {
    body = <div className={SHEET}><KnowledgeSecret item={newSecret ? undefined : item!} parentId={parentId} onSaved={data.onSaved} onClose={() => { setNewSecret(false); if (item) router.push(data.backTo(item)); }} /></div>;
  } else if (item) {
    body = <div className={SHEET}><KnowledgeEditor key={itemId} item={item} onSaved={data.onSaved} onClose={() => router.push(data.backTo(item))} /></div>;
  } else if (itemId) {
    body = itemError ? <Card><ReadFailed text={itemError} onRetry={data.retryItem} /></Card>
      : <div aria-busy="true" className={`${SHEET} space-y-4 p-4`} data-testid="knowledge-item-loading"><p role="status" className="sr-only">Открываем материал…</p><Skeleton className="h-11 w-32" /><Skeleton className="h-6 w-2/3" /><Skeleton className="h-4 w-full" /></div>;
  } else if (data.text) body = <LibraryFound {...place} />;
  else if (data.caseId) body = <Card className="px-5"><KnowledgeDossiers key={data.caseId} caseId={data.caseId} tab={params.get("tab")} search="" onFolder={data.reload} /></Card>;
  else if (data.view !== "list") body = <LibraryState {...place} />;
  else if (data.atHome) body = <LibraryHome {...place} />;
  else body = <LibraryFolder {...place} onPickFiles={pickFiles} onSecret={openSecret} />;

  return (
    <KnowledgeFrame
      section={null}
      search={opened ? null : <LibrarySearch value={data.search} onChange={data.setSearch} />}
      actions={opened ? null : <LibraryActions data={data} actions={actions} importRunning={importRunning} onSecret={openSecret} onPickFiles={pickFiles} onPickFolder={() => directoryRef.current?.click()} />}
    >
      <div className="@container/kb min-w-0" data-testid="knowledge-library">
        <div className="@container/kbl grid min-w-0 gap-4">
          {body}
          {opened ? null : <LibraryDock data={data} actions={actions} />}
        </div>
      </div>
      <LibraryOverlays data={data} actions={actions} folderById={folderById} fileRef={fileRef} directoryRef={directoryRef} onImportRunning={setImportRunning} />
    </KnowledgeFrame>
  );
}
