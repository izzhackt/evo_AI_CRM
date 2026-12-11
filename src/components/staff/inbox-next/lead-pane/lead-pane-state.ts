"use client";

import { useSyncExternalStore } from "react";

/**
 * «Свёрнута ли панель лида» помнится в браузере (решение владельца 11.12.2026: панель сворачивается). Сервер и первый
 * кадр клиента всегда «открыта» — гидратация совпадает, а сохранённое значение подхватывается сразу после неё.
 */
const KEY = "evo:inbox:lead-pane-collapsed";
const listeners = new Set<() => void>();
let memory: boolean | null = null;

function read(): boolean {
  try { return window.localStorage.getItem(KEY) === "1"; } catch { return false; }
}

export function setLeadPaneCollapsed(collapsed: boolean): void {
  try { window.localStorage.setItem(KEY, collapsed ? "1" : "0"); } catch { /* приватный режим: помним до перезагрузки */ }
  memory = collapsed;
  for (const listener of listeners) listener();
}

const snapshot = () => memory ?? read();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function useLeadPaneCollapsed(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}

/** Лист панели лида (уже 72 rem): открывают две кнопки шапки — значок рядом с действиями и строка под именем на телефоне. */
let sheetOpen = false;
const sheetListeners = new Set<() => void>();
export function setLeadPaneSheet(open: boolean): void {
  sheetOpen = open;
  for (const listener of sheetListeners) listener();
}
const sheetSubscribe = (listener: () => void) => { sheetListeners.add(listener); return () => { sheetListeners.delete(listener); }; };
export function useLeadPaneSheet(): boolean {
  return useSyncExternalStore(sheetSubscribe, () => sheetOpen, () => false);
}
