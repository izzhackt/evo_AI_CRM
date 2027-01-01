"use client";

import { Suspense, use, useEffect, useRef, useState } from "react";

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

/**
 * Первый ответ приезжает потоком (`use`), а после обновления страницы прежние цифры остаются, пока не приедут новые:
 * `router.refresh()` — переход React, и `use()` нового обещания задержал бы вместе с карточкой всю очередь. Второе значение — «новые
 * цифры ещё едут».
 */
function useStreamed<T>(read: Promise<T>): readonly [T, boolean] {
  const [first] = useState(read);
  const initial = use(first);
  const [latest, setLatest] = useState({ read: first, value: initial });
  useEffect(() => {
    if (read === latest.read) return;
    let current = true;
    void read.then((value) => { if (current) setLatest({ read, value }); });
    return () => { current = false; };
  }, [read, latest.read]);
  return [latest.value, read !== latest.read];
}

function Loading({ label }: Readonly<{ label: string }>) {
  return (
    <div aria-busy="true" data-today-sales-loading="">
      <p role="status" className="sr-only">{label}</p>
      <Skeleton className="h-62 w-full rounded-card" />
    </div>
  );
}

function Card({ board, read }: Props) {
  const [value, refreshing] = useStreamed(read);
  return value.status === "hidden" ? null : <TodaySales board={board} read={value} refreshing={refreshing} />;
}

/**
 * Место карточки «Лиды и конверсия»: цифры приезжают потоком после страницы, поэтому «Сегодня» их не ждёт. Пока их нет — заглушка той
 * же высоты, чтобы очередь не прыгала; на вкладке не про продажи нет и заглушки.
 */
export function TodaySalesSlot({ board, read }: Props) {
  const { selection } = useTodayView(board);
  const elsewhere = selection.department !== null && selection.department.section !== "sales";
  return (
    <Suspense fallback={elsewhere ? null : <Loading label="Загружаем лиды и конверсию…" />}>
      <Card board={board} read={read} />
    </Suspense>
  );
}

function List({ board, read, list }: Props & Readonly<{ list: SalesList }>) {
  const [value] = useStreamed(read);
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

/** Список за числом воронки на месте «Сегодня»; по прямой ссылке цифры могут ещё ехать — тогда заглушка. */
export function TodaySalesListSlot(props: Props & Readonly<{ list: SalesList }>) {
  return (
    <Suspense fallback={<Loading label="Загружаем список лидов…" />}>
      <List {...props} />
    </Suspense>
  );
}

/** Список закрыт — фокус возвращается на число, которым его открыли: иначе он пропадает вместе со списком. */
export function useSalesListFocusReturn(list: SalesList | null) {
  const opened = useRef<SalesList["step"] | null>(null);
  useEffect(() => {
    if (list) { opened.current = list.step; return; }
    const step = opened.current;
    opened.current = null;
    // Только потерянный фокус: вкладку или ссылку, по которой нажали, не отбираем.
    if (step && (document.activeElement === null || document.activeElement === document.body)) {
      document.querySelector<HTMLElement>(`[data-sales-step="${step}"] a`)?.focus();
    }
  }, [list]);
}
