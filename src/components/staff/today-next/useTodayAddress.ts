"use client";

import type { TodayBand } from "@/lib/v3/today-queue";
import { todayHref } from "@/lib/v3/today-view";

import { openAddressHash, useAddressHash } from "../queue/useAddressHash";

/** Чей список и какая группа «Сегодня» открыты — после «#» адреса (`useAddressHash`). */
export function useTodayAddress(): string {
  return useAddressHash();
}

export function openTodayView(who: string, group: TodayBand | null): void {
  openAddressHash(todayHref(who, group));
}
