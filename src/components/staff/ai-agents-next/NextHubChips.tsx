"use client";

import { Button } from "@/components/ui/button";

import { useScrollable } from "./use-scrollable";

/**
 * Примеры поручений выбранного агента (`AI_AGENT_STARTERS`) под полем (хаб C): пример кладётся в поле, а не отправляется. На
 * компьютере — пилюли 40 px по центру, на телефоне — карточки в две строки, ряд листается вбок (фокус и имя у ряда — только
 * пока он прокручивается). Цель нажатия — не ниже 44 px.
 */
export function NextHubChips({ starters, onPick }: Readonly<{ starters: readonly string[]; onPick: (text: string) => void }>) {
  const [row, scrolls] = useScrollable<HTMLUListElement>(starters.join("\n"));
  if (starters.length === 0) return null;
  return (
    <ul
      ref={row}
      aria-label="Примеры поручений"
      tabIndex={scrolls ? 0 : undefined}
      data-testid="v3-aia-chips"
      className="-mx-4 mt-1.5 flex justify-center-safe gap-2 self-stretch overflow-x-auto px-4 py-1.5 [scrollbar-width:none] focus-visible:-outline-offset-2 @2xl:mx-0 @2xl:mt-2 @2xl:flex-wrap @2xl:gap-x-2 @2xl:gap-y-1 @2xl:overflow-visible @2xl:p-0 [&::-webkit-scrollbar]:hidden"
    >
      {starters.map((starter) => (
        <li key={starter} className="flex shrink-0">
          <Button
            type="button"
            variant="ghost"
            onClick={() => onPick(starter)}
            className="group/chip h-auto min-h-11 justify-start border-0 bg-transparent p-0 text-start whitespace-normal hover:bg-transparent"
          >
            <span className="flex min-h-[3.75rem] w-[15.5rem] items-center rounded-2xl border border-border-strong px-3.5 py-2.5 t-label text-fg-2 transition-colors duration-150 group-hover/chip:bg-surface group-hover/chip:text-fg motion-reduce:transition-none @2xl:min-h-10 @2xl:w-auto @2xl:rounded-full @2xl:px-[0.9375rem] @2xl:py-0 @2xl:whitespace-nowrap">
              {starter}
            </span>
          </Button>
        </li>
      ))}
    </ul>
  );
}
