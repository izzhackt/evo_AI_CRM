"use client";

import type { Ref } from "react";
import { XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import type { HubPick } from "./hub-start";

/**
 * Упоминание выбранного агента в поле поручения — «@ Продажи (Closer) ×» (холст P3 «Премиум», 29.11.2026): на телефоне
 * короткое имя плитки («@ Продажи ×»). Стоит в левом верхнем углу поля, первая строка текста начинается за ним (отступ
 * считает поле). Имя — рисунок (агент назван в подписи поля); «×» — настоящая кнопка 44 px: снимает выбор, назад к плиткам.
 * У роли с одним агентом плиток нет (`onClear` не задан) — упоминание остаётся одной подписью, без «×».
 */
export function NextHubMention({ pick, onClear, ref }: Readonly<{ pick: HubPick; onClear?: () => void; ref?: Ref<HTMLSpanElement> }>) {
  return (
    <span
      ref={ref}
      data-testid="v3-aia-mention"
      className={cn(
        "absolute start-4 top-3.5 z-[1] inline-flex h-8 max-w-[calc(100%-2rem)] items-center rounded-[10px] bg-surface-2 ps-2.5 text-sm leading-5 font-medium whitespace-nowrap text-fg @2xl:start-6 @2xl:top-6",
        onClear ? "pe-0.5" : "pe-2.5",
      )}
    >
      <span aria-hidden="true" className="me-1 text-fg-2">@</span>
      <span aria-hidden="true" className="min-w-0 truncate @2xl:hidden">{pick.short}</span>
      <span aria-hidden="true" className="hidden min-w-0 truncate @2xl:inline">{pick.title}</span>
      {onClear ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onClear}
          aria-label={`Убрать агента: ${pick.title}`}
          data-testid="v3-aia-mention-clear"
          className="group/x -my-1.5 -ms-1.5 -me-2.5 size-11 flex-none border-0 bg-transparent p-0 text-fg-2 hover:bg-transparent active:scale-100 focus-visible:outline-none"
        >
          <span className="flex size-[1.375rem] items-center justify-center rounded-full transition-colors duration-150 group-hover/x:bg-border group-hover/x:text-fg group-focus-visible/x:outline-2 group-focus-visible/x:outline-offset-1 group-focus-visible/x:outline-focus-ring motion-reduce:transition-none">
            <XIcon aria-hidden="true" className="size-3.5" strokeWidth={2.2} />
          </span>
        </Button>
      ) : null}
    </span>
  );
}
