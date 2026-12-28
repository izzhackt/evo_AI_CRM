"use client";

import { Card } from "@/components/ui/card";
import type { KnowledgeItem } from "@/lib/knowledge-library-contract";

import { KnowledgeCanonicalSearch } from "../KnowledgeCanonicalSearch";
import { buildCrumbs } from "./library-model";
import { LibraryCrumbs } from "./LibraryCrumbs";
import { LibraryStates } from "./LibraryStates";
import { LibraryTable } from "./LibraryTable";
import type { KnowledgeActions } from "./useKnowledgeActions";
import type { KnowledgeData } from "./useKnowledgeData";

type Props = Readonly<{ data: KnowledgeData; actions: KnowledgeActions; folderById: ReadonlyMap<string, KnowledgeItem> }>;

/** «Неразобранное», «На уточнении», «Архив» и «Корзина» раздела: путь, соседние состояния и список. */
export function LibraryState({ data, actions, folderById }: Props) {
  return (
    <>
      <LibraryCrumbs crumbs={buildCrumbs(data.area, null, data.view, data.folders, data.href)}><LibraryStates data={data} /></LibraryCrumbs>
      <Card className="px-3 py-2!"><LibraryTable data={data} actions={actions} folderById={folderById} /></Card>
    </>
  );
}

const SCOPES = [["all", "Вся база"], ["folder", "Эта папка"]] as const;

/** Найденное: материалы базы (в папке можно сузить поиск до неё) и ниже — материалы самой CRM. */
export function LibraryFound({ data, actions, folderById }: Props) {
  const { text, parentId, searchAll } = data;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className="min-w-0 t-section text-fg [overflow-wrap:anywhere]">Поиск: «{text}»</h2>
        {parentId ? (
          <div role="group" aria-label="Где искать" className="v3-segments flex w-fit items-center rounded-ctl px-0.5">
            {SCOPES.map(([scope, label]) => (
              <button key={scope} type="button" aria-pressed={data.searchScope === scope} onClick={() => data.setSearchScope(scope)} className="v3-choice inline-flex min-h-11 items-center rounded-card px-4 t-label text-fg-2 hover:text-fg">{label}</button>
            ))}
          </div>
        ) : null}
      </div>
      <Card className="px-3 py-2!"><LibraryTable data={data} actions={actions} folderById={folderById} /></Card>
      {searchAll ? <Card className="px-5"><KnowledgeCanonicalSearch key={text} search={text} onOpen={() => data.setSearch("")} /></Card> : null}
    </>
  );
}
