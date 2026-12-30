"use client";

import { Suspense, use } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import type { TodaySalesRead } from "@/lib/v3/today-sales-source";
import type { TodayBoard } from "@/lib/v3/today-team";

import { TodaySales } from "./TodaySales";
import { useTodayView } from "./useTodayView";

type Props = Readonly<{ board: TodayBoard; read: Promise<TodaySalesRead> }>;

function Card({ board, read }: Props) {
  const value = use(read);
  return value.status === "hidden" ? null : <TodaySales board={board} read={value} />;
}

/**
 * Место карточки «Лиды и конверсия»: цифры приезжают потоком после страницы, поэтому «Сегодня» их не ждёт. Пока их нет — заглушка той
 * же высоты, чтобы очередь не прыгала; на вкладке не про продажи нет и заглушки.
 */
export function TodaySalesSlot({ board, read }: Props) {
  const { selection } = useTodayView(board);
  const elsewhere = selection.department !== null && selection.department.section !== "sales";
  const placeholder = (
    <div aria-busy="true" data-today-sales-loading="">
      <p role="status" className="sr-only">Загружаем лиды и конверсию…</p>
      <Skeleton className="h-62 w-full rounded-card" />
    </div>
  );
  return (
    <Suspense fallback={elsewhere ? null : placeholder}>
      <Card board={board} read={read} />
    </Suspense>
  );
}
