"use client";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Примеры поручений агента в пустом чате (холст «Чат C v2»): пилюли с рамкой; пример кладётся в поле, а не отправляется.
 * Компьютер — ряд по центру под полем, пилюля 44 px; телефон — прокручиваемый вбок ряд над полем, пилюля 36 px в цели 44 px
 * (у ряда фокус и имя: клавиатура его листает). Пилюлю рисует внутренний `span`, как у примеров хаба (`NextHubChips`):
 * `rounded-full` на самой кнопке набора проигрывает её `rounded-ctl` — `cn` не сливает токены скругления.
 */
export function NextChatStarters({ starters, onPick, phone = false }: Readonly<{ starters: readonly string[]; onPick: (text: string) => void; phone?: boolean }>) {
  if (starters.length === 0) return null;
  return (
    <ul
      aria-label="Примеры поручений"
      tabIndex={phone ? 0 : undefined}
      data-testid={phone ? "v3-aia-starters-phone" : "v3-aia-starters"}
      className={cn(
        "flex gap-2",
        phone
          ? "mx-auto w-full max-w-[45rem] overflow-x-auto px-4 pb-2 [scrollbar-width:none] focus-visible:-outline-offset-2 md:hidden [&::-webkit-scrollbar]:hidden"
          : "mx-auto max-w-[45rem] flex-wrap justify-center px-6 pb-6 max-md:hidden",
      )}
    >
      {starters.map((starter) => (
        <li key={starter} className="shrink-0">
          <Button
            type="button"
            variant="ghost"
            onClick={() => onPick(starter)}
            className="group/chip h-11 border-0 bg-transparent px-0 hover:bg-transparent active:scale-100"
          >
            <span
              className={cn(
                "inline-flex items-center rounded-full border border-border bg-surface t-label text-fg-2 transition-colors duration-150 group-hover/chip:border-control-edge group-hover/chip:text-fg motion-reduce:transition-none",
                phone ? "h-9 px-3.5" : "h-11 px-4",
              )}
            >
              {starter}
            </span>
          </Button>
        </li>
      ))}
    </ul>
  );
}
