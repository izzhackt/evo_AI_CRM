"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";

import { DataTable, EmptyState } from "@/components/kit";
import { Button } from "@/components/ui/button";
import type { KnowledgeItem } from "@/lib/knowledge-library-contract";
import { cn } from "@/lib/utils";

import { ELSEWHERE, IN_FOLDER, isElsewhere, itemHref, LibraryProvider, libraryRows, type LibraryRow } from "./LibraryColumns";
import { EMPTY_VIEWS, VIEW_NAMES } from "./library-model";
import { PhoneSelectAll } from "./PhoneSelectAll";
import { ReadFailed } from "./ReadFailed";
import type { KnowledgeActions } from "./useKnowledgeActions";
import type { KnowledgeData } from "./useKnowledgeData";

/**
 * Материалы папки, поиска или состояния: `DataTable` над строками сервера (по 100). Ищет сервер (поле в шапке страницы), сортировка по заголовку —
 * по показанным строкам; «Показать ещё» читает следующую страницу курсором. `divided` — над таблицей стоят вложенные папки.
 */
export function LibraryTable({ data, actions, folderById, divided = false }: Readonly<{ data: KnowledgeData; actions: KnowledgeActions; folderById: ReadonlyMap<string, KnowledgeItem>; divided?: boolean }>) {
  const router = useRouter();
  const { rows, shown, error, loading, page, selected, view, text, href } = data;
  // Отметка и открытое меню строк не меняют: таблица перечитывает их, только когда пришёл новый список или папки.
  const { searchAll } = data;
  const lines = useMemo(() => libraryRows({ rows, text, view, searchAll }, folderById), [rows, text, view, searchAll, folderById]);
  if (error && rows.length === 0) return <ReadFailed text={error} onRetry={data.reload} />;
  if (shown && rows.length === 0 && !page?.hasMore) return <EmptyState title={text ? "В базе знаний ничего не нашлось" : view === "list" ? "Материалов пока нет" : EMPTY_VIEWS[view]} />;
  const title = text ? `поиск «${text}»` : view === "list" ? folderById.get(data.parentId ?? "")?.title ?? "раздел" : VIEW_NAMES[view];
  return (
    <div className={cn("grid min-w-0 gap-2", divided && "border-t border-border pt-2")} aria-busy={loading}>
      {shown && rows.length > 0 ? <PhoneSelectAll label="Выбрать показанные материалы" text="Выбрать показанные" checked={rows.every((item) => selected.has(item.id))} onChange={data.toggleAll} /> : null}
      <LibraryProvider value={{ data, actions, folderById }}>
        <DataTable<LibraryRow>
          label={`Материалы: ${title}`}
          data={lines}
          columns={isElsewhere(data) ? ELSEWHERE : IN_FOLDER}
          getRowId={(item) => item.id}
          getRowLabel={(item) => item.title}
          onRowClick={(item) => router.push(itemHref(item, href))}
          searchPlaceholder={null}
          paginate={false}
          columnMenu={false}
          loading={!shown && !error}
          partial={Boolean(page?.hasMore)}
        />
      </LibraryProvider>
      {error ? <p role="alert" className="px-4 t-body-compact text-danger">{error}</p> : null}
      {shown && page?.hasMore ? <div className="text-center"><Button variant="ghost" disabled={loading} onClick={() => void data.more()}>{loading ? "Загружаем…" : "Показать ещё"}</Button></div> : null}
    </div>
  );
}
