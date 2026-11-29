"use client";

import { CornerDownRightIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Примеры поручений выбранного агента (`AI_AGENT_STARTERS`) под полем (холст P3 «Премиум», 29.11.2026): список строк по левому
 * краю со значком ↳, под курсором — мягкая подложка; пример кладётся в поле, а не отправляется. На телефоне — не больше двух
 * строк, каждая в одну строку с многоточием (полный текст — в имени кнопки). Цель нажатия — не ниже 44 px.
 */
export function NextHubChips({ starters, onPick }: Readonly<{ starters: readonly string[]; onPick: (text: string) => void }>) {
  if (starters.length === 0) return null;
  return (
    <ul aria-label="Примеры поручений" data-testid="v3-aia-chips" className="mt-3 flex w-full flex-col gap-0.5 self-stretch px-1 @2xl:px-2.5">
      {starters.map((starter, index) => (
        <li key={starter} className={cn("flex min-w-0", index >= 2 && "hidden @2xl:flex")}>
          <Button
            type="button"
            variant="ghost"
            onClick={() => onPick(starter)}
            className="h-auto min-h-11 w-full min-w-0 justify-start gap-3 rounded-xl border-0 bg-transparent px-3.5 py-2.5 text-start text-sm leading-5 font-medium text-fg-2 hover:bg-surface-2 hover:text-fg active:scale-100 @2xl:text-[15px] @2xl:leading-[22px]"
          >
            <CornerDownRightIcon aria-hidden="true" className="size-4 shrink-0 text-fg-3" strokeWidth={1.9} />
            <span className="min-w-0 truncate @2xl:whitespace-normal">{starter}</span>
          </Button>
        </li>
      ))}
    </ul>
  );
}
