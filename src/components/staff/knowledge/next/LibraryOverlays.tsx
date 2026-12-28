"use client";

import { DetailSheet } from "@/components/kit";
import type { KnowledgeItem } from "@/lib/knowledge-library-contract";

import { KnowledgeAssignCase } from "../KnowledgeAssignCase";
import { KnowledgeExport } from "../KnowledgeExport";
import { KnowledgeImport } from "../KnowledgeImport";
import { KnowledgeTree } from "../KnowledgeTree";
import { LibraryDialogs } from "./LibraryDialogs";
import type { KnowledgeActions } from "./useKnowledgeActions";
import type { KnowledgeData } from "./useKnowledgeData";

/**
 * Окна «Базы знаний», которые живут в корне: перенос локальной базы смонтирован всё время (закрытое окно не останавливает идущий
 * перенос), три выгрузки (раздел или папка, вся база, выбранное), «Привязать к делу», дерево всех папок и окно названия или переноса.
 * Какое открыто и куда вернуть фокус — `useLibraryWindows`.
 */
export function LibraryOverlays({ data, actions, folderById, fileRef, directoryRef, onImportRunning }: Readonly<{
  data: KnowledgeData;
  actions: KnowledgeActions;
  folderById: ReadonlyMap<string, KnowledgeItem>;
  fileRef: React.RefObject<HTMLInputElement | null>;
  directoryRef: React.RefObject<HTMLInputElement | null>;
  onImportRunning: (running: boolean) => void;
}>) {
  const { area, parentId, folders, folderRevision, refresh, reload } = data;
  const { windows } = actions;
  const { current, subject } = windows;
  // Окна на `<dialog>` фокус сами не возвращают: ждём кадр, пока верхний слой уйдёт.
  const close = () => { windows.close(); requestAnimationFrame(windows.returnFocus); };
  const closed = (open: boolean) => { if (!open) close(); };
  return (
    <>
      <input ref={fileRef} type="file" multiple hidden onChange={(event) => { actions.upload(event.target.files); event.target.value = ""; }} />
      <input ref={directoryRef} type="file" multiple hidden {...{ webkitdirectory: "" }} onChange={(event) => { actions.upload(event.target.files); event.target.value = ""; }} />
      <KnowledgeImport open={current === "import"} onClose={close} onChanged={reload} onRunningChange={onImportRunning} />
      <KnowledgeExport open={current === "export-place"} onOpenChange={closed} ids={parentId ? [parentId] : undefined} area={area} label={parentId ? "Выгрузить папку" : area === "internal" ? "Выгрузить внутреннюю базу" : "Выгрузить раздел"} />
      <KnowledgeExport open={current === "export-all"} onOpenChange={closed} label="Выгрузить всю базу" />
      <KnowledgeExport open={current === "export"} onOpenChange={closed} ids={subject.map((item) => item.id)} label="Выгрузить выбранное" />
      {current === "assign" && folderRevision === refresh ? <KnowledgeAssignCase items={[...subject]} folders={folders} onClose={close} onSaved={reload} /> : null}
      <DetailSheet title="Все папки" open={current === "tree"} onOpenChange={(open) => { if (!open) windows.close(); }} onCloseAutoFocus={(event) => { event.preventDefault(); windows.returnFocus(); }}>
        <KnowledgeTree folders={folderRevision === null ? null : folders} folderError={data.folderError} onRetryFolders={data.retryFolders} area={area} parentId={parentId} view={data.view}
          section={null} href={data.href} sections={false} onNavigate={() => { data.setSearch(""); windows.close(); }} />
      </DetailSheet>
      <LibraryDialogs data={data} actions={actions} folderById={folderById} />
    </>
  );
}
