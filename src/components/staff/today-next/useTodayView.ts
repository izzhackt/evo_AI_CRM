"use client";

import type { TodayBoard } from "@/lib/v3/today-team";
import { todayAddress, todayCounts, todaySelection } from "@/lib/v3/today-view";

import { useTodayAddress } from "./useTodayAddress";

/**
 * Что открыто на «Сегодня»: чей список и какая группа. Всё уже на странице, поэтому выбор не ходит на сервер, но живёт в адресе: его
 * можно переслать, а «Назад» возвращает прежний. Чего в списке нет (или стало ноль) — открыто всё; `asked` помнит выбранную группу и
 * тогда: у следующего человека она откроется снова.
 */
export function useTodayView(board: TodayBoard) {
  const address = todayAddress(useTodayAddress());
  const selection = todaySelection(board, address.who);
  const counts = todayCounts(selection.lists);
  const asked = board.bands.find((band) => band === address.group) ?? null;
  return { selection, counts, asked, group: asked && counts[asked] !== 0 ? asked : null };
}
