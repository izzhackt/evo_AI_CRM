import { CheckIcon, MessageCircleMoreIcon, PowerOffIcon, TrendingUpIcon, TriangleAlertIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import type { HubGlyph, HubStatus } from "./hub-model";

const TILE = {
  // Строка «Всех агентов»: тёплая подложка стола; под курсором строки темнеет (`group/row`).
  row: "size-10 rounded-xl bg-bg transition-colors duration-150 group-hover/row:bg-surface-2 motion-reduce:transition-none",
  // Плитка выбора на старте: белая с волосяной рамкой; выбранная — тёмное кольцо через полосу стола (контур, а не тень:
  // в режиме высокой контрастности тень пропадает, контур остаётся).
  pick: "size-12 rounded-[15px] border border-border bg-surface transition-colors duration-150 group-hover/tile:border-border-strong group-aria-pressed/tile:outline-2 group-aria-pressed/tile:outline-offset-[3px] group-aria-pressed/tile:outline-fg motion-reduce:transition-none @2xl:size-[3.25rem] @2xl:rounded-2xl",
} as const;
const ICON = {
  row: { chat: "size-[22px]", trend: "size-6", code: "t-caption" },
  pick: { chat: "size-6 @2xl:size-[26px]", trend: "size-[26px] @2xl:size-7", code: "t-item" },
} as const;

/**
 * Плитка агента: пузырь чата у продаж, стрелка роста у аналитики, две буквы страны у куратора. Рисунок: имя агента написано
 * рядом, плитка скрыта от читалки. `row` — 40 px в строке «Всех агентов», `pick` — 48 px (на компьютере 52 px) в ряду выбора на старте хаба C.
 */
export function NextHubTile({ glyph, size = "row", className }: Readonly<{ glyph: HubGlyph; size?: keyof typeof TILE; className?: string }>) {
  const icon = ICON[size];
  return (
    <span
      aria-hidden="true"
      data-glyph={glyph.kind === "code" ? glyph.code : glyph.kind}
      className={cn("flex shrink-0 items-center justify-center text-fg", TILE[size], className)}
    >
      {glyph.kind === "chat" ? <MessageCircleMoreIcon className={icon.chat} strokeWidth={1.75} />
        : glyph.kind === "trend" ? <TrendingUpIcon className={icon.trend} strokeWidth={1.6} />
          : <span className={icon.code}>{glyph.code}</span>}
    </span>
  );
}

/** Три полоски «Работает»: движутся, только если движение разрешено (`.v3-aia-bars` в ai-agents.css). */
function Bars() {
  return (
    <span aria-hidden="true" className="v3-aia-bars flex h-3 w-4 shrink-0 items-center justify-center gap-0.5">
      <span /><span /><span />
    </span>
  );
}

const TONE = { working: "text-ok", danger: "text-danger", warn: "text-warn", neutral: "text-fg-2" } as const;

/**
 * Состояние агента словом со значком (слово обязательно, цвет его подкрепляет; красный — только проблема): «Работает» —
 * зелёные полоски, «Ошибка» — треугольник, «Готово» — галочка, «Выключен» — значок питания. `compact` — под плиткой и в строке телефона.
 */
export function NextHubStatus({ status, compact = false, className }: Readonly<{ status: HubStatus; compact?: boolean; className?: string }>) {
  const icon = compact ? "size-3.5" : "size-4";
  return (
    <span className={cn("inline-flex shrink-0 items-center", compact ? "gap-[5px] font-medium" : "gap-2 t-label", TONE[status.tone], className)}>
      {status.icon === "bars" ? <Bars />
        : status.icon === "alert" ? <TriangleAlertIcon aria-hidden="true" className={icon} strokeWidth={2.25} />
          : status.icon === "check" ? <CheckIcon aria-hidden="true" className={icon} strokeWidth={2.25} />
            : status.icon === "off" ? <PowerOffIcon aria-hidden="true" className={icon} strokeWidth={2} />
              : null}
      {status.word}
    </span>
  );
}

/** Ключ Claude не задан: одна строка на виду (предупреждение о риске не прячется), на телефоне короче. */
export function NextHubKeyMissing({ className }: Readonly<{ className?: string }>) {
  return (
    <p role="status" className={cn("flex items-start gap-2 t-body-compact text-warn", className)} data-testid="v3-aia-key-missing">
      <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="@2xl:hidden">Нет ключа Claude: агенты не запустятся.</span>
      <span className="hidden @2xl:inline">Ключ Claude не задан: агенты не запустятся. Его добавляет администратор.</span>
    </p>
  );
}
