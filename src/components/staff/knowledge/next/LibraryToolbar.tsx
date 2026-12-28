"use client";

import { useRef } from "react";
import { DownloadIcon, EllipsisIcon, FileTextIcon, FolderInputIcon, FolderPlusIcon, ListTreeIcon, LockIcon, PlusIcon, RefreshCwIcon, SearchIcon, UploadIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";

import type { KnowledgeActions } from "./useKnowledgeActions";
import type { KnowledgeData } from "./useKnowledgeData";

/** Поиск по всей базе: ищет сервер по названиям, описаниям и тексту страниц. */
export function LibrarySearch({ value, onChange }: Readonly<{ value: string; onChange: (value: string) => void }>) {
  return (
    <div className="relative w-full min-w-0 @[58rem]:w-[18.75rem] @[58rem]:shrink">
      <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-3" aria-hidden="true" />
      <Input type="search" maxLength={240} aria-label="Поиск по базе знаний" placeholder="Найти материал" value={value} onChange={(event) => onChange(event.target.value)} className="pl-9" />
    </div>
  );
}

/**
 * «Создать» — единственная красная кнопка: страница, папка, файлы и целая папка в открытое место. В корзине, архиве и других состояниях её
 * нет: создавать там негде. В «⋯» — дерево всех папок, выгрузка и перенос локальной базы.
 */
export function LibraryActions({ data, actions, importRunning, onSecret, onPickFiles, onPickFolder }: Readonly<{
  data: KnowledgeData;
  actions: KnowledgeActions;
  importRunning: boolean;
  onSecret: () => void;
  onPickFiles: () => void;
  onPickFolder: () => void;
}>) {
  const createButton = useRef<HTMLButtonElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const { busy, windows } = actions;
  const secrets = data.area === "secrets";
  const place = data.parentId ? "Выгрузить папку" : data.area === "internal" ? "Выгрузить внутреннюю базу" : "Выгрузить раздел";
  return (
    <>
      {data.view === "list" && !data.caseId ? (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild><Button ref={createButton} data-testid="knowledge-create-menu"><PlusIcon aria-hidden="true" />Создать</Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-56">
            {secrets
              ? <DropdownMenuItem onSelect={onSecret}><LockIcon aria-hidden="true" />Доступ</DropdownMenuItem>
              : <DropdownMenuItem onSelect={() => actions.create("page", createButton.current)}><FileTextIcon aria-hidden="true" />Страницу</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => actions.create("folder", createButton.current)}><FolderPlusIcon aria-hidden="true" />Папку</DropdownMenuItem>
            {secrets ? null : (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={busy} onSelect={onPickFiles}><UploadIcon aria-hidden="true" />Загрузить файлы</DropdownMenuItem>
                <DropdownMenuItem disabled={busy} onSelect={onPickFolder}><FolderInputIcon aria-hidden="true" />Загрузить папку</DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild><Button ref={moreButton} variant="outline" size="icon" aria-label="Ещё действия с базой знаний" data-testid="knowledge-more-menu"><EllipsisIcon aria-hidden="true" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-64">
          <DropdownMenuItem onSelect={() => windows.open("tree", moreButton.current)}><ListTreeIcon aria-hidden="true" />Все папки списком</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => windows.open("export-place", moreButton.current)}><DownloadIcon aria-hidden="true" />{place}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => windows.open("export-all", moreButton.current)}><DownloadIcon aria-hidden="true" />Выгрузить всю базу</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => windows.open("import", moreButton.current)}><RefreshCwIcon aria-hidden="true" />Перенос локальной базы{importRunning ? " · идёт" : ""}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
