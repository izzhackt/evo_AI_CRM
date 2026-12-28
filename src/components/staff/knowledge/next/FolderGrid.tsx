"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { KnowledgeItem } from "@/lib/knowledge-library-contract";

import { folderLook } from "./folder-look";
import { FolderTile } from "./FolderTile";
import { ItemMenu } from "./ItemMenu";
import { insideWords } from "./library-model";
import type { KnowledgeActions } from "./useKnowledgeActions";
import type { KnowledgeData } from "./useKnowledgeData";

/** Папки плитками, шесть в ряд: первые `first`, остальные — по «Показать ещё». `children` — плитки разделов после папок (главная). */
export function FolderGrid({ data, actions, folders, folderById, first = 18, label, children }: Readonly<{
  data: KnowledgeData;
  actions: KnowledgeActions;
  folders: readonly KnowledgeItem[];
  folderById: ReadonlyMap<string, KnowledgeItem>;
  first?: number;
  label: string;
  children?: React.ReactNode;
}>) {
  const [all, setAll] = useState(false);
  const { home, selected } = data;
  // Только что созданная папка не прячется под «Показать ещё».
  const shown = all || folders.slice(first).some((folder) => folder.id === actions.madeFolder) ? folders : folders.slice(0, first);
  const rest = folders.length - shown.length;
  return (
    <div className="grid gap-2">
      <ul aria-label={label} className="grid grid-cols-2 gap-y-3 @lg/kb:grid-cols-3 @2xl/kb:grid-cols-4 @4xl/kb:grid-cols-6">
        {shown.map((folder) => (
          <FolderTile
            key={folder.id}
            href={data.href({ area: folder.area, folder: folder.id })}
            title={folder.title}
            note={home === undefined ? null : home && insideWords(home.folders[folder.id] ?? 0, folder.area)}
            look={folderLook(folder, folderById)}
            picking={selected.size > 0}
            chosen={selected.has(folder.id)}
            check={<Checkbox aria-label={`Выбрать папку: ${folder.title}`} checked={selected.has(folder.id)} onCheckedChange={(on) => data.toggle(folder.id, on === true)} />}
            menu={<ItemMenu items={[folder]} label={`Действия с папкой: ${folder.title}`} data={data} actions={actions} />}
          />
        ))}
        {children}
      </ul>
      {rest > 0 ? <div className="text-center"><Button variant="ghost" onClick={() => setAll(true)}>Показать ещё {rest}</Button></div> : null}
    </div>
  );
}
