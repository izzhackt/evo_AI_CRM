"use client";

import { Suspense, use, useEffect } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { SALES_STEP_WORDS, salesListNote, salesOwner, type SalesList } from "@/lib/v3/today-sales";
import type { TodaySalesRead } from "@/lib/v3/today-sales-source";
import type { TodayBoard } from "@/lib/v3/today-team";
import { todayHref } from "@/lib/v3/today-view";

import { nameAddressHash } from "../queue/useAddressHash";
import { TodaySales } from "./TodaySales";
import { TodaySalesLeads } from "./TodaySalesLeads";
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

function List({ board, read, list }: Props & Readonly<{ list: SalesList }>) {
  const value = use(read);
  const { selection, asked } = useTodayView(board);
  const back = todayHref(selection.who, asked);
  const owner = value.status === "available" ? salesOwner(value.data.scope, board, selection, value.actorMembershipId) : null;
  const missing = owner === null;
  // Ссылку открыли там, где списка нет (вкладка не про продажи, цифры не прочитались): остаётся обычная страница.
  useEffect(() => { if (missing) nameAddressHash(back); }, [missing, back]);
  if (value.status !== "available" || !owner) return null;
  const who = owner.unowned ? "Без ответственного" : owner.membershipId === null ? null
    : owner.membershipId === value.actorMembershipId ? "Мои" : selection.lists[0]?.label ?? null;
  return (
    <TodaySalesLeads
      key={`${list.period}:${list.source}:${list.step}:${owner.membershipId}:${owner.unowned}`}
      query={{ ...list, owner: owner.membershipId, unowned: owner.unowned, offset: 0 }}
      title={SALES_STEP_WORDS[list.step]}
      description={salesListNote(list, who)}
      today={value.data.today}
      back={back}
    />
  );
}

/** Список за числом воронки на месте «Сегодня». Цифры уже прочитаны карточкой, поэтому заглушки нет. */
export function TodaySalesListSlot(props: Props & Readonly<{ list: SalesList }>) {
  return (
    <Suspense fallback={null}>
      <List {...props} />
    </Suspense>
  );
}
