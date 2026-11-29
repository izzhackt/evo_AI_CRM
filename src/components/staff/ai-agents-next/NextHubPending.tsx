import Link from "next/link";
import { ArrowRightIcon } from "lucide-react";

import { pluralRu } from "@/lib/v3/ai-agents-view";
import { cn } from "@/lib/utils";

/**
 * «N ждут решения · Разобрать →» — одна тихая строка по центру (хаб C, холст владельца 29.11.2026; вместо тёмного островка):
 * «Разобрать» ведёт в «На одобрение» агента, у которого их больше всего (общей очереди нет, у каждого агента своя). Инициалы —
 * адресаты свежих черновиков: нейтральные круги, только буквы и только рисунок — число сказано словами; в области уже 336 px
 * (телефон 360 px) их нет, чтобы строка не переносилась. Ждать нечего — строки нет.
 */
export function NextHubPending({ total, href, faces, className }: Readonly<{ total: number; href: string; faces: readonly string[]; className?: string }>) {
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
      <span className="t-item whitespace-nowrap underline-offset-4 group-hover/pending:underline group-focus-visible/pending:underline">Разобрать</span>
      <ArrowRightIcon aria-hidden="true" className="-ms-1 size-4 shrink-0" strokeWidth={2} />
    </Link>
  );
}
