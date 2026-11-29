import { CheckIcon, MessageCircleMoreIcon, PowerOffIcon, TrendingUpIcon, TriangleAlertIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import type { HubGlyph, HubStatus } from "./hub-model";

/**
 * Плитка агента на хабе v2 (холст владельца 27.11.2026): тёплая подложка стола и линейный значок — пузырь чата у продаж,
 * стрелка роста у аналитики, две буквы страны у куратора. Рисунок: имя агента написано рядом, плитка скрыта от читалки.
 * `mini` — 24 px в поле «Кому поручить» (белая с волосяной рамкой). На строке под курсором плитка темнеет (`group/row`).
 */
export function NextHubTile({ glyph, mini = false, className }: Readonly<{ glyph: HubGlyph; mini?: boolean; className?: string }>) {
  const icon = mini ? "size-3.5" : "size-[22px]";
  return (
    <span
      aria-hidden="true"
      data-glyph={glyph.kind === "code" ? glyph.code : glyph.kind}
      className={cn(
        "flex shrink-0 items-center justify-center text-fg",
        mini
          ? "size-6 rounded-[7px] border border-border bg-surface"
          : "size-10 rounded-xl bg-bg transition-colors duration-150 group-hover/row:bg-surface-2 motion-reduce:transition-none",
        className,
      )}
    >
      {glyph.kind === "chat" ? <MessageCircleMoreIcon className={icon} strokeWidth={1.75} />
        : glyph.kind === "trend" ? <TrendingUpIcon className={mini ? icon : "size-6"} strokeWidth={1.6} />
          : <span className="t-caption">{glyph.code}</span>}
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
 * зелёные полоски, «Ошибка» — треугольник, «Готово» — галочка, «Выключен» — значок питания. `compact` — в строке телефона.
 */
export function NextHubStatus({ status, compact = false }: Readonly<{ status: HubStatus; compact?: boolean }>) {
  const icon = compact ? "size-3.5" : "size-4";
  return (
    <span className={cn("inline-flex shrink-0 items-center", compact ? "gap-[5px] font-medium" : "gap-2 t-label", TONE[status.tone])}>
      {status.icon === "bars" ? <Bars />
        : status.icon === "alert" ? <TriangleAlertIcon aria-hidden="true" className={icon} strokeWidth={2.25} />
          : status.icon === "check" ? <CheckIcon aria-hidden="true" className={icon} strokeWidth={2.25} />
            : status.icon === "off" ? <PowerOffIcon aria-hidden="true" className={icon} strokeWidth={2} />
              : null}
      {status.word}
    </span>
  );
}
