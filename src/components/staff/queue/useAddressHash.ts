"use client";

import { useSearchParams } from "next/navigation";
import { useSyncExternalStore } from "react";

/** Адрес сменила сама страница: своего события у `pushState` нет. */
const MOVED = "staff-address-hash";
const MOVES = ["popstate", "hashchange", MOVED] as const;

function onMove(moved: () => void): () => void {
  for (const move of MOVES) window.addEventListener(move, moved);
  return () => { for (const move of MOVES) window.removeEventListener(move, moved); };
}

/**
 * Часть адреса после «#»: в ней стоит, что открыто на месте, без нового чтения («Сегодня» — чей список, «Задачи» — какая стопка).
 * Не в `?…`: сменившийся `?` роутер при перечитывании принимает за другую страницу — читает её дважды, а при двух перечитываниях
 * подряд (две завершённые задачи) перезагружает целиком.
 */
export function useAddressHash(): string {
  useSearchParams(); // меню ведёт на эту же страницу: роутер меняет адрес без события
  return useSyncExternalStore(onMove, () => window.location.hash, () => "");
}

export function openAddressHash(href: string): void {
  window.history.pushState(null, "", href);
  window.dispatchEvent(new Event(MOVED));
}

/** То же место под своим именем: «Назад» к адресу без «#» не возвращает. */
export function nameAddressHash(hash: string): void {
  window.history.replaceState(null, "", hash);
  window.dispatchEvent(new Event(MOVED));
}
