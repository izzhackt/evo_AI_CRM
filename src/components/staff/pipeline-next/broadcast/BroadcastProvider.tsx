"use client";

import type { ReactNode } from "react";

import { BroadcastContext, type BroadcastValue } from "./broadcast-context";
import { useBroadcastPicks } from "./useBroadcastPicks";
import { useBroadcastRun } from "./useBroadcastRun";

/** Рассылка на доске: только у администратора (`enabled`); у остальных контекста нет и доска рисуется как прежде. */
export function BroadcastProvider({ enabled, stages, children }: Readonly<{
  enabled: boolean;
  stages: BroadcastValue["stages"];
  children: ReactNode;
}>) {
  const run = useBroadcastRun(enabled);
  const picks = useBroadcastPicks();
  return <BroadcastContext.Provider value={enabled ? { stages, run, picks } : null}>{children}</BroadcastContext.Provider>;
}
