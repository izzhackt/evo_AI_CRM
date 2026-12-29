"use client";

import { useEffect, useMemo, useState } from "react";

import { hasSearchText } from "@/lib/search-match";
import {
  firstPile, laterGroups, pileFromHash, pileIsPartial, pileNumber, searchTasks, shownPiles, taskPiles, timePile, TIME_PILES, type PileAccess, type TaskBoard, type TaskPile,
} from "@/lib/v3/task-piles";
import { taskIsOpen, type QueueTask, type TaskQueueWindow } from "@/lib/v3/task-queue";

import { queueHref, type QueueParams } from "../../queue/queue-url";
import { nameAddressHash, openAddressHash, useAddressHash } from "../../queue/useAddressHash";
import { focusQueueRow } from "../../queue/useQueueKeyboard";
import { dueBandLabel } from "../../queue/due-bucket";
import type { RecentCompletion, TaskRowPermissions } from "../TaskQueueRow";
import { useRecentCompletions } from "../useRecentCompletions";
import type { TaskListGroup } from "./TaskList";
import type { PileItem } from "./TaskPileRow";
import type { TaskLead } from "./task-table-model";
import { useTaskBulk } from "./useTaskBulk";

const STEP = 20;
const LATER_LABEL = { later: "Дальше", none: "Без срока" } as Readonly<Record<string, string>>;

/**
 * Состояние страницы «Задачи»: какая стопка открыта (после «#» адреса), что ищут, сколько строк показано, что только что завершено и что
 * выбрано. Открытые задачи вкладки уже на странице, поэтому стопки и поиск переключаются сразу; «Сделано» и вкладки читает сервер.
 */
export function useTaskBoard({ board, clients: read, clientsRead, access, initialPile, initialQuery, window: size, nowIso, day, permissions, sheet }: Readonly<{
  board: TaskBoard;
  clients: Readonly<Record<string, TaskLead>>;
  clientsRead: boolean;
  access: PileAccess;
  /** Стопка из прежнего адреса (`?due=`, `?type=case`); null — открыть ближайшее дело. */
  initialPile: TaskPile | null;
  initialQuery: string;
  window: TaskQueueWindow;
  nowIso: string;
  day: string;
  permissions: TaskRowPermissions;
  /** Открытая панель: по ссылке на задачу под панелью стоит стопка, где эта задача лежит. */
  sheet: Readonly<{ key: string }> | null;
}>) {
  const named = pileFromHash(useAddressHash());
  const now = useMemo(() => new Date(nowIso), [nowIso]);
  const bands = useMemo(() => [{ key: "open", label: "", count: null, danger: false, rows: board.open }], [board.open]);
  const completions = useRecentCompletions(bands);
  const open = completions.shown[0].rows;
  // Завершённую задачу обновлённый список уже не читает, а строка с «Отменить» ещё стоит: её клиент остаётся назван.
  const [kept, setKept] = useState<Readonly<Record<string, TaskLead>>>({});
  const clients = { ...kept, ...read };
  // Завершённая из поиска ещё стоит среди открытых с «Отменить», а перечитанный список уже принёс её в «Сделано»: строка одна.
  const opened = new Set(open.map((task) => task.key));
  const finished = (board.finished ?? []).filter((task) => !opened.has(task.key));
  const piles = taskPiles(open, finished, { view: board.view, actorMembershipId: permissions.actorMembershipId, now, hasLead: (key) => Boolean(clients[key]?.leadId) });
  const shown = shownPiles(piles, board.view, access);
  // Ближайшее дело вкладки выбирается один раз: опустевшая стопка остаётся открытой, список под рукой не меняется сам.
  const nearest = () => {
    const target = open.find((task) => task.key === sheet?.key);
    return { view: board.view, pile: target ? timePile(target, now) : firstPile(piles, shown) };
  };
  const [first, setFirst] = useState(nearest);
  if (first.view !== board.view) setFirst(nearest());
  const asked = board.finished ? "done" : named ?? initialPile;
  const hash = asked && !board.finished ? `#${asked}` : "";
  // Прежний адрес называет стопку в `?…`, а панель задачи и вкладки строят свой: сразу дописываем её после «#», иначе под панелью открылась бы
  // другая, а набранный поиск пропал бы.
  const unnamed = named ? "" : hash;
  useEffect(() => { if (unnamed) nameAddressHash(unnamed); }, [unnamed]);
  const pile = asked && shown.includes(asked) ? asked : first.pile;

  const params: QueueParams = { view: board.view === "mine" ? null : board.view, status: board.finished ? "done" : null, window: size === 1 ? null : String(size) };
  const href = (overrides: QueueParams = {}) => queueHref("/tasks", params, overrides);

  const [query, setQuery] = useState(initialQuery);
  // Открыли другое место — стопку из адреса, «Сделано», меню «Задачи»: прежний поиск её не закрывает. «Искать в сделанных» несёт его в адресе.
  const place = board.finished ? "done" : hash;
  const [searchedAt, setSearchedAt] = useState(place);
  if (searchedAt !== place) {
    setSearchedAt(place);
    setQuery(board.finished ? initialQuery : "");
  }
  const searching = hasSearchText(query);
  // Найденное стоит в том же порядке, что в стопках: звонки (свежие первыми), просроченное, на сегодня, позже, закрытое.
  const list = searching ? searchTasks([...TIME_PILES.flatMap((key) => piles[key]), ...finished], query, (key) => clients[key]?.name ?? null) : piles[pile];
  const listKey = searching ? `?${query}` : pile;
  const [grown, setGrown] = useState({ key: listKey, count: STEP });
  const limit = grown.key === listKey ? grown.count : STEP;
  const visible = list.slice(0, limit);
  const groups: readonly TaskListGroup[] = !searching && pile === "later"
    ? laterGroups(visible, now).map(({ bucket, rows }) => ({ key: bucket, label: LATER_LABEL[bucket] ?? dueBandLabel(bucket, day), rows }))
    : visible.length ? [{ key: listKey, label: null, rows: visible }] : [];

  const items: readonly PileItem[] = shown.map((key) => {
    const count = piles[key].filter((task) => !completions.recent[task.key]).length;
    if (key === "done") return { pile: key, count, number: null, href: href({ status: "done", window: null }), onOpen: board.finished ? () => setQuery("") : undefined };
    const target = `${href({ status: null, window: board.finished ? null : params.window })}#${key}`;
    return {
      pile: key, count, number: pileNumber(count, pileIsPartial(key, board.cutOff) || (key === "leads" && !clientsRead)), href: target,
      onOpen: board.finished ? undefined : () => { setQuery(""); openAddressHash(target); },
    };
  });

  return {
    completions, piles, pile, items, searching, query, setQuery, groups, params, href, hash,
    clients,
    onCompleted: (task: QueueTask, completion: RecentCompletion) => {
      if (clients[task.key]) setKept((current) => ({ ...current, [task.key]: clients[task.key] }));
      completions.completed(task, bands[0], board.open.findIndex((row) => row.key === task.key), completion);
    },
    found: list.length,
    hidden: list.length - visible.length,
    showMore: () => {
      const next = list[limit]?.key;
      setGrown({ key: listKey, count: limit + STEP });
      // Клавиатура продолжает с первой открывшейся строки, а не с начала страницы.
      if (next) requestAnimationFrame(() => focusQueueRow(next));
    },
    bulk: useTaskBulk(list.filter((task) => taskIsOpen(task.status)), visible.map((task) => task.key), completions.recent, permissions, true, now),
  };
}
