import { BotMessageSquareIcon, MessageCircleMoreIcon, TrendingUpIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import type { HubGlyph } from "./hub-model";

const SIZES = {
  sm: { box: "size-7 rounded-lg", icon: "size-4", code: "t-caption" },
  md: { box: "size-9 rounded-[10px]", icon: "size-[18px]", code: "t-caption" },
  lg: { box: "size-14 rounded-2xl", icon: "size-7", code: "t-item" },
} as const;

/**
 * Плитка агента в чате (холст «Чат C v2»): тот же значок, что на хабе (`NextHubTile`) — пузырь чата у продаж, стрелка роста у
 * аналитики, две буквы страны у куратора, — но белая с волосяной рамкой, как на холсте: 28 px у ответа, 36 px в переключателе,
 * 56 px в пустом чате. `quiet` — подложка стола без рамки (строки меню агентов). Рисунок: имя агента всегда написано рядом.
 */
export function NextChatTile({ glyph, size = "sm", quiet = false, className }: Readonly<{
  glyph: HubGlyph;
  size?: keyof typeof SIZES;
  quiet?: boolean;
  className?: string;
}>) {
  const look = SIZES[size];
  return (
    <span
      aria-hidden="true"
      data-glyph={glyph.kind === "code" ? glyph.code : glyph.kind}
      className={cn("flex shrink-0 items-center justify-center text-fg", look.box, quiet ? "bg-bg" : "border border-border bg-surface", className)}
    >
      {glyph.kind === "chat" ? <MessageCircleMoreIcon className={look.icon} strokeWidth={1.75} />
        : glyph.kind === "assistant" ? <BotMessageSquareIcon className={look.icon} strokeWidth={1.75} />
        : glyph.kind === "trend" ? <TrendingUpIcon className={look.icon} strokeWidth={1.75} />
          : <span className={look.code}>{glyph.code}</span>}
    </span>
  );
}
