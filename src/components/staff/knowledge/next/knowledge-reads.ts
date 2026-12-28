"use client";

import { useCallback, useEffect, useState } from "react";

import type { KnowledgeHome, KnowledgeItem, KnowledgePage } from "@/lib/knowledge-library-contract";

import { knowledgeFetch } from "../client";

const wordsOf = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);

/** Все папки базы (страницами по 200): плитки, дерево, путь и список «Куда». `folderRevision` — какое чтение уже пришло; null — ещё ни одного. */
export function useKnowledgeFolders(refresh: number) {
  const [folders, setFolders] = useState<KnowledgeItem[]>([]);
  const [folderRevision, setFolderRevision] = useState<number | null>(null);
  const [folderError, setFolderError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let stopped = false;
    void (async () => {
      const result: KnowledgeItem[] = [];
      let cursor: KnowledgePage["nextCursor"] = null;
      do {
        const query = new URLSearchParams({ mode: "folders", limit: "200" });
        if (cursor) { query.set("afterTitle", cursor.title); query.set("afterId", cursor.id); }
        const next = await knowledgeFetch<KnowledgePage>(`list?${query}`);
        result.push(...next.items);
        if (next.hasMore && (!next.nextCursor || next.nextCursor.id === cursor?.id)) throw new Error("Не удалось загрузить все папки.");
        cursor = next.nextCursor;
      } while (cursor && !stopped);
      if (!stopped) { setFolders(result); setFolderRevision(refresh); setFolderError(false); }
    })().catch(() => { if (!stopped) setFolderError(true); });
    return () => { stopped = true; };
  }, [refresh, attempt]);
  return { folders, folderRevision, folderError, retryFolders: () => { setFolderError(false); setAttempt((value) => value + 1); } };
}

/** Числа папок и последние изменения. undefined — ещё читаются, null — сервер их не считает (база без миграции 494): папки открываются и без чисел. */
export function useKnowledgeHome(refresh: number) {
  const [home, setHome] = useState<KnowledgeHome | null | undefined>(undefined);
  const [homeAt, setHomeAt] = useState<Date | null>(null);
  const [homeError, setHomeError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    void knowledgeFetch<KnowledgeHome | null>("home", { signal: abort.signal })
      .then((value) => { setHome(value); setHomeAt(new Date()); setHomeError(""); })
      .catch((cause) => { if (!abort.signal.aborted) setHomeError(wordsOf(cause, "Не удалось прочитать последние изменения.")); });
    return () => abort.abort();
  }, [refresh, attempt]);
  return { home, homeAt, homeError, retryHome: () => { setHomeError(""); setAttempt((value) => value + 1); } };
}

/** Открытый материал (`?item=`). После сохранения редактор отдаёт новую версию сам — второго чтения нет. */
export function useKnowledgeItem(itemId: string | null) {
  const [selectedItem, setSelectedItem] = useState<KnowledgeItem | null>(null);
  const [itemError, setItemError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!itemId) return;
    const abort = new AbortController();
    void knowledgeFetch<KnowledgeItem>(`item/${itemId}`, { signal: abort.signal }).then((item) => { setSelectedItem(item); setItemError(""); })
      .catch((cause) => { if (!abort.signal.aborted) setItemError(wordsOf(cause, "Не удалось открыть материал.")); });
    return () => abort.abort();
  }, [itemId, attempt]);
  const retryItem = useCallback(() => { setItemError(""); setAttempt((value) => value + 1); }, []);
  return { selectedItem, setSelectedItem, itemError, retryItem };
}
