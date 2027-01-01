"use client";

import { createContext, useContext, type ReactNode } from "react";

/** Окно «Только просмотр» открывают и те, кто сам ничего не отправил: им не нужно идти на сервер за отказом. */
export const VIEW_ONLY_REFUSED_EVENT = "evo-view-only-refused";

const ViewOnlyContext = createContext(false);

export function ViewOnlyProvider({ value, children }: Readonly<{ value: boolean; children: ReactNode }>) {
  return <ViewOnlyContext.Provider value={value}>{children}</ViewOnlyContext.Provider>;
}

/** Страница открыта «Смотреть как»: то, что браузер запоминает и досылает сам, под чужими глазами не делается. */
export function useViewOnly(): boolean {
  return useContext(ViewOnlyContext);
}

export function showViewOnlyNotice(): void {
  window.dispatchEvent(new Event(VIEW_ONLY_REFUSED_EVENT));
}
