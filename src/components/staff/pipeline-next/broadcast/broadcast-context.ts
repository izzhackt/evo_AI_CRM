"use client";

import { createContext, useContext } from "react";

import type { BroadcastPicks } from "./useBroadcastPicks";
import type { BroadcastRun } from "./useBroadcastRun";

export type BroadcastValue = Readonly<{
  /** Этапы доски по порядку — для «по колонкам» в панели. */
  stages: readonly Readonly<{ key: string; title: string }>[];
  run: BroadcastRun;
  picks: BroadcastPicks;
}>;

/** `null` — рассылки у этого человека нет (не администратор) или компонент стоит вне доски: ничего не рисуется. */
export const BroadcastContext = createContext<BroadcastValue | null>(null);

export const useBroadcast = (): BroadcastValue | null => useContext(BroadcastContext);
