"use client";

import { EmptyState } from "@/components/kit";
import { Card } from "@/components/ui/card";
import { KNOWLEDGE_AREA_NAMES, type KnowledgeItem } from "@/lib/knowledge-library-contract";

import { KnowledgeRecentSkeleton, KnowledgeTilesSkeleton } from "../KnowledgeSkeleton";
import { AREA_LOOK } from "./folder-look";
import { FolderGrid } from "./FolderGrid";
import { FolderTile } from "./FolderTile";
import { foldersIn, insideWords } from "./library-model";
import { LibraryStates } from "./LibraryStates";
import { ReadFailed } from "./ReadFailed";
import { RecentMaterials } from "./RecentMaterials";
import type { KnowledgeActions } from "./useKnowledgeActions";
import type { KnowledgeData } from "./useKnowledgeData";

const AREAS = ["clients", "raw", "secrets"] as const;

/**
 * Главная «Базы знаний» (вид выбран 28.12.2026): папки внутренней базы и остальные разделы плитками, ниже — что меняли последним.
 * Папок с разделами на экране не больше трёх рядов, остальные — по «Показать ещё».
 */
export function LibraryHome({ data, actions, folderById }: Readonly<{ data: KnowledgeData; actions: KnowledgeActions; folderById: ReadonlyMap<string, KnowledgeItem> }>) {
  const { folders, folderRevision, folderError, home, homeAt, homeError } = data;
  return (
    <>
      <Card className="px-3">
        <h2 className="sr-only">Папки</h2>
        {folderError ? <ReadFailed text="Папки не загрузились." onRetry={data.retryFolders} testId="knowledge-folders-error" />
          : folderRevision === null ? <KnowledgeTilesSkeleton />
            : (
              <FolderGrid data={data} actions={actions} folders={foldersIn(folders, "internal", null)} folderById={folderById} first={15} label="Папки и разделы базы знаний">
                {AREAS.map((area) => (
                  <FolderTile key={area} href={data.href({ area, folder: null })} title={KNOWLEDGE_AREA_NAMES[area]} look={AREA_LOOK[area]} note={home === undefined ? null : home && insideWords(home.areas[area].materials, area)} />
                ))}
              </FolderGrid>
            )}
      </Card>
      {home === null ? <LibraryStates data={data} /> : (
        <section aria-labelledby="knowledge-recent" className="grid gap-1">
          <div className="flex flex-wrap items-center justify-between gap-x-4">
            <h2 id="knowledge-recent" className="t-section text-fg">Недавно изменённые</h2>
            <LibraryStates data={data} />
          </div>
          <Card size="sm" className="overflow-hidden py-0!">
            {homeError && !home ? <ReadFailed text={homeError} onRetry={data.retryHome} />
              : home === undefined ? <KnowledgeRecentSkeleton />
                : home.recent.length ? <RecentMaterials items={home.recent} folderById={folderById} href={data.href} now={homeAt} />
                  : <EmptyState title="Материалов пока нет" description="Создайте страницу или загрузите файлы — здесь будет видно, что меняли последним." />}
          </Card>
        </section>
      )}
    </>
  );
}
