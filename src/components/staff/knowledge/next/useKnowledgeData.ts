"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { KNOWLEDGE_AREAS, type KnowledgeArea, type KnowledgeItem, type KnowledgePage, type KnowledgeQuery } from "@/lib/knowledge-library-contract";

import { knowledgeFetch } from "../client";
import type { KnowledgeView } from "../KnowledgeTree";
import { useKnowledgeFolders, useKnowledgeHome, useKnowledgeItem } from "./knowledge-reads";
import type { KnowledgeHref } from "./library-model";

/** Прочитанный список и то, по какому запросу он прочитан. */
type Loaded = Readonly<{ key: string; items: readonly KnowledgeItem[]; page: KnowledgePage; at: Date }>;

/** Страница списка. Вложенные папки стоят над списком плитками: страница из одних папок — ещё не материалы, читаем дальше. */
async function readList(query: Readonly<Record<string, string>>, after: KnowledgePage["nextCursor"], signal?: AbortSignal): Promise<KnowledgePage> {
  const result = await knowledgeFetch<KnowledgePage>(`list?${new URLSearchParams({ ...query, ...(after ? { afterTitle: after.title, afterId: after.id } : {}) })}`, { signal });
  return query.mode === "list" && result.nextCursor && result.items.every((item) => item.kind === "folder") ? readList(query, result.nextCursor, signal) : result;
}

/**
 * Чтение «Базы знаний»: адрес (`area`, `folder`, `item`, `view`, `case`), папки, числа и список открытого места. Главная обходится папками и
 * последними изменениями, списка она не читает; в папке список — материалы, а вложенные папки стоят над ним плитками. Поиск ведёт
 * сервер (задержка 250 мс), «Показать ещё» — по курсору. Здесь только чтение; команды — `useKnowledgeActions`.
 */
export function useKnowledgeData() {
  const params = useSearchParams();
  const area = (KNOWLEDGE_AREAS.includes(params.get("area") as KnowledgeArea) ? params.get("area") : "internal") as KnowledgeArea;
  const parentId = params.get("folder");
  const itemId = params.get("item");
  const caseId = area === "clients" ? params.get("case") : null;
  const view: KnowledgeView = ["trash", "review", "archive", "inbox"].includes(params.get("view") ?? "") ? params.get("view") as KnowledgeView : "list";
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [search, setSearch] = useState("");
  const [searchScope, setSearchScope] = useState<"all" | "folder">("all");
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const { folders, folderRevision, folderError, retryFolders } = useKnowledgeFolders(refresh);
  const { home, homeAt, homeError, retryHome } = useKnowledgeHome(refresh);
  const { selectedItem, setSelectedItem, itemError, retryItem } = useKnowledgeItem(itemId);
  const href: KnowledgeHref = useCallback((next) => {
    const query = new URLSearchParams();
    query.set("area", next.area ?? area);
    const folder = next.folder === undefined ? parentId : next.folder;
    if (folder) query.set("folder", folder);
    if (next.view && next.view !== "list") query.set("view", next.view);
    if (next.item) query.set("item", next.item);
    return `/knowledge?${query}`;
  }, [area, parentId]);
  // Перешли в другое место — поиск закончен: иначе открытая из находок папка осталась бы под их списком. Открытый материал поиск не сбрасывает.
  const place = href({ view });
  const [searchPlace, setSearchPlace] = useState(place);
  if (!itemId && place !== searchPlace) { setSearchPlace(place); setSearch(""); setSearchScope("all"); }
  const text = search.trim();
  // Поиск «в этой папке» есть только внутри папки; в корне раздела и в состояниях ищем по всей базе.
  const scope = parentId ? searchScope : "all";
  const atHome = area === "internal" && !parentId && view === "list" && !text;
  const query = useMemo(() => {
    const value: KnowledgeQuery & { scopeParentId?: string } = { mode: text ? "search" : view, area, parentId, limit: 100 };
    if (text) {
      value.search = text;
      if (scope === "all") delete value.area;
      else if (parentId) value.scopeParentId = parentId;
    }
    return Object.fromEntries(Object.entries(value).filter(([, val]) => val !== null && val !== undefined).map(([key, val]) => [key, String(val)]));
  }, [area, parentId, text, scope, view]);
  const listKey = JSON.stringify(query);
  const listless = atHome || Boolean(caseId);
  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => {
      setError(""); setSelected(new Set());
      if (listless) return;
      setLoading(true);
      void readList(query, null, abort.signal).then((page) => { if (!abort.signal.aborted) setLoaded({ key: JSON.stringify(query), items: page.items, page, at: new Date() }); }).catch((cause) => { if (!abort.signal.aborted) setError(cause.message); }).finally(() => { if (!abort.signal.aborted) setLoading(false); });
    }, text ? 250 : 0);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [query, refresh, text, listless]);
  const current = !listless && loaded?.key === listKey ? loaded : null;
  const rows = useMemo(() => (!current ? [] : view === "list" && !text ? current.items.filter((item) => item.kind !== "folder") : [...current.items]), [current, view, text]);
  async function more() {
    if (!current?.page.nextCursor) return;
    setLoading(true);
    try {
      const page = await readList(query, current.page.nextCursor);
      // Пока читали, могли перейти в другое место: к его списку чужие строки не добавляются.
      setLoaded((old) => old?.key === listKey ? { ...old, page, items: [...old.items, ...page.items.filter((item) => !old.items.some((prior) => prior.id === item.id))] } : old);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось загрузить материалы."); }
    finally { setLoading(false); }
  }
  const toggle = (id: string, on: boolean) => setSelected((old) => { const next = new Set(old); if (on) next.add(id); else next.delete(id); return next; });
  const toggleAll = (on: boolean) => setSelected(on ? new Set(rows.map((item) => item.id)) : new Set());
  const onSaved = useCallback((saved: KnowledgeItem) => {
    setSelectedItem(saved);
    setLoaded((old) => old && { ...old, items: old.items.map((item) => item.id === saved.id ? saved : item) });
    setRefresh((value) => value + 1);
  }, [setSelectedItem, setLoaded, setRefresh]);
  return {
    params, area, parentId, itemId, caseId, view, scope, href, folders, folderRevision, folderError, home, homeAt, homeError, page: current?.page ?? null, loadedAt: loaded?.at ?? null, selectedItem, itemError,
    place, search, text, searchScope, refresh, loading, error, shown: current !== null, rows, atHome, searchAll: Boolean(text) && scope === "all", selected,
    /** Что за список перед глазами: найденное — обычные материалы, даже если искать начали из корзины. */
    listView: text ? "list" as const : view,
    /** Куда вернуться из открытого материала: к находкам, если его нашли поиском, иначе — в его папку. */
    backTo: (item: KnowledgeItem) => (text ? searchPlace : href({ area: item.area, folder: item.parent_id, item: null })),
    setSearch, setSearchScope, setSelected, toggle, toggleAll, reload: () => setRefresh((value) => value + 1), retryFolders, retryHome, retryItem, more, onSaved,
  };
}

export type KnowledgeData = ReturnType<typeof useKnowledgeData>;
