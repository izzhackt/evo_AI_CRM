"use client";

import type { CSSProperties } from "react";

import { SIDE_PILES, type TaskPile } from "@/lib/v3/task-piles";
import { cn } from "@/lib/utils";

import { QueueTabLink } from "../../queue/QueueTabLink";
import { PILE_COPY } from "./pile-copy";
import { TaskPilePicture } from "./TaskPilePicture";

export type PileItem = Readonly<{
  pile: TaskPile;
  count: number;
  /** Число на карточке («12», «12+», «…»); null — отметка вместо числа. */
  number: string | null;
  href: string;
  /** Задачи стопки уже на странице: открывается на месте. Нет — переход к серверу. */
  onOpen?: () => void;
}>;

/** Черта перед первой из стопок «о ком и от кого»: они повторяют те же задачи, что лежат в стопках по времени слева. */
const DIVIDER = "@4xl:relative @4xl:before:absolute @4xl:before:inset-y-5 @4xl:before:-left-1 @4xl:before:w-px @4xl:before:bg-border @4xl:before:content-['']";

/** Ряд стопок: картинка с числом, название и короткая подсказка. Нажатие открывает задачи стопки под рядом. */
export function TaskPileRow({ items, current }: Readonly<{ items: readonly PileItem[]; current: TaskPile | null }>) {
  const firstSide = items.find((item) => (SIDE_PILES as readonly string[]).includes(item.pile))?.pile;
  return (
    <nav aria-label="Стопки задач" className="v3-soft-card min-w-0 p-3.5">
      <ul className="grid grid-cols-2 gap-2 @xl:grid-cols-4 @4xl:grid-cols-[repeat(var(--piles),minmax(0,1fr))]" style={{ "--piles": items.length } as CSSProperties}>
        {items.map(({ pile, count, number, href, onOpen }) => {
          const { title, hint, tone } = PILE_COPY[pile];
          return (
            <li key={pile} className={cn("min-w-0", pile === firstSide && DIVIDER)}>
              <QueueTabLink href={href} current={pile === current} onSelect={onOpen}
                className="relative block rounded-2xl py-3 text-center hover:bg-surface-2 aria-[current=page]:bg-accent-weak [&>svg]:absolute [&>svg]:top-3 [&>svg]:right-3">
                <span className="block" data-task-pile={pile}><TaskPilePicture tone={tone} count={number === null ? 3 : count} number={number} /></span>
                <span className="mt-1.5 block t-item text-fg">{title}</span>
                <span className="block t-meta text-fg-2">{hint}</span>
                {number === null ? null : <span className="sr-only">{number === "…" ? "число неизвестно" : `задач: ${number}`}</span>}
              </QueueTabLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
