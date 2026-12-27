"use client";

import { useSearchParams } from "next/navigation";
import { useSyncExternalStore } from "react";

import type { TodayBand } from "@/lib/v3/today-queue";
import { todayHref } from "@/lib/v3/today-view";

/** Адрес сменила сама страница: своего события у `pushState` нет. */
const MOVED = "today-view";
const MOVES = ["popstate", "hashchange", MOVED] as const;

function onMove(moved: () => void): () => void {
  for (const move of MOVES) window.addEventListener(move, moved);
  return () => { for (const move of MOVES) window.removeEventListener(move, moved); };
}

/**
 * Часть адреса «Сегодня» после «#»: в ней стоит, чей список и какая группа открыты. Не в `?who=`: сменившийся `?` роутер при
 * перечитывании принимает за другую страницу — читает её дважды, а при двух перечитываниях подряд (две завершённые задачи)
 * перезагружает целиком.
 */
export function useTodayAddress(): string {
  useSearchParams(); // «Сегодня» в меню ведёт сюда же: роутер меняет адрес без события
  return useSyncExternalStore(onMove, () => window.location.hash, () => "");
}

export function openTodayView(who: string, group: TodayBand | null): void {
  window.history.pushState(null, "", todayHref(who, group));
  window.dispatchEvent(new Event(MOVED));
}
