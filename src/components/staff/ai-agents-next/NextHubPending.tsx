import Link from "next/link";
import { ArrowRightIcon } from "lucide-react";

import { pluralRu } from "@/lib/v3/ai-agents-view";
import { cn } from "@/lib/utils";

import type { HubWaiting } from "./hub-wait";

/**
 * «N ждут решения · Разобрать →» — одна тихая строка по центру (хаб C, холст владельца 29.11.2026; вместо тёмного островка):
 * «Разобрать» ведёт в «На одобрение» агента, у которого их больше всего (общей очереди нет, у каждого агента своя). Инициалы —
 * адресаты свежих черновиков: нейтральные круги, только буквы и только рисунок — число сказано словами; в области уже 336 px
 * (телефон 360 px) их нет, чтобы строка не переносилась. Ждать нечего — строки нет.
 */
export function NextHubPending({ waiting: { total, href, agent }, faces, className }: Readonly<{ waiting: HubWaiting; faces: readonly string[]; className?: string }>) {
  return (
    <Link
      href={href}
      data-testid="v3-aia-pending"
      className={cn("group/pending inline-flex min-h-11 max-w-full flex-wrap items-center justify-center gap-x-2 rounded-full px-2 text-fg @2xl:gap-x-2.5", className)}
    >
      {faces.length > 0 ? (
        <span aria-hidden="true" className="hidden shrink-0 items-center @min-[21rem]:flex">
          {faces.map((face, index) => (
            <span
              key={`${face}-${index}`}
              className={cn("flex size-7 items-center justify-center rounded-full border-2 border-bg bg-surface-2 t-caption text-fg-2 @2xl:size-8", index > 0 && "-ms-1 @2xl:-ms-1.5")}
            >
              {face}
            </span>
          ))}
        </span>
      ) : null}
      <span className="t-label whitespace-nowrap">
        <span className="font-semibold tabular-nums">{total}</span> {pluralRu(total, ["ждёт", "ждут", "ждут"])} решения
      </span>
      <span aria-hidden="true" className="text-fg-3">·</span>
      <span className="t-item whitespace-nowrap underline-offset-4 group-hover/pending:underline group-focus-visible/pending:underline">Разобрать{agent ? <span className="sr-only">: {agent.title}</span> : null}</span>
      <ArrowRightIcon aria-hidden="true" className="-ms-1 size-4 shrink-0" strokeWidth={2} />
    </Link>
  );
}

/**
 * «[13] ждут решения · Продажи 7 →» над заголовком старта (холст P3 «Премиум», вариант V2 «Над заголовком», выбор владельца
 * 29.11.2026): тихий белый чип 36 px внутри ссылки 44 px, волосяная рамка, полное скругление, число — белыми цифрами в графитовом
 * круге (не красный: это не беда, а работа), без тени и без инициалов. Число — у всех агентов роли, а ссылка открывает «На
 * одобрение» одного (у кого их больше всего), поэтому он назван рядом серым — и числом, если там не все («Продажи 7»); имя для
 * читалки — полное и со счётом («очередь «Продажи (Closer)», 7 из 13»). Агент роли один — называть нечего. Ждать нечего —
 * чипа нет.
 */
export function NextHubWaitChip({ waiting: { total, href, agent } }: Readonly<{ waiting: HubWaiting }>) {
  const partial = agent !== null && agent.count < total;
  return (
    <Link href={href} data-testid="v3-aia-pending" className="v3-aia-wait group/pending mb-5 inline-flex min-h-11 max-w-full items-center text-fg">
      <span className="inline-flex h-9 max-w-full items-center gap-2 rounded-full border border-border bg-surface ps-1.5 pe-3.5 t-label whitespace-nowrap transition-colors duration-150 group-hover/pending:border-border-strong motion-reduce:transition-none">
        <span className="inline-flex h-6 min-w-[1.625rem] shrink-0 items-center justify-center rounded-full bg-fg px-[7px] text-xs leading-4 font-semibold text-surface tabular-nums">{total}</span>
        <span className="underline-offset-4 group-hover/pending:underline group-focus-visible/pending:underline">{pluralRu(total, ["ждёт", "ждут", "ждут"])} решения</span>
        {agent ? (
          <span aria-hidden="true" className="inline-flex min-w-0 items-center gap-2 text-fg-2" data-testid="v3-aia-pending-agent">
            <span>·</span><span className="min-w-0 truncate">{agent.short}{partial ? ` ${agent.count}` : ""}</span>
          </span>
        ) : null}
        <ArrowRightIcon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
      </span>
      {agent ? <span className="sr-only">: очередь «{agent.title}»{partial ? `, ${agent.count} из ${total}` : ""}</span> : null}
    </Link>
  );
}
