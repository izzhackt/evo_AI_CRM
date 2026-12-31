"use client";

import { ChevronRightIcon } from "lucide-react";
import { Fragment } from "react";

import { B2B_STAGE_LABELS, B2B_STAGES, type B2bBoardPartner, type B2bStage } from "@/lib/v3/b2b";
import { cn } from "@/lib/utils";

/** Вся воронка партнёров одной полосой: сколько на каждом этапе. Нажатие оставляет в списке один этап, второе — снимает. */
export function StageStrip({ partners, value, onChange }: Readonly<{
  partners: readonly B2bBoardPartner[]; value: B2bStage | null; onChange: (stage: B2bStage | null) => void;
}>) {
  return (
    <div role="group" aria-label="Этапы партнёров" className="order-last flex basis-full items-center @5xl:order-none @5xl:min-w-0 @5xl:flex-1 @5xl:basis-0">
      {B2B_STAGES.map((stage, index) => {
        const total = partners.filter((partner) => partner.stage === stage).length;
        const active = stage === value;
        return (
          <Fragment key={stage}>
          {/* Стрелки — путь до партнёрства; «Не интересно» стоит отдельно. */}
          {index > 0 && stage !== "declined" ? <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 text-fg-3" /> : null}
          <button type="button" aria-pressed={active} disabled={total === 0 && !active} onClick={() => onChange(active ? null : stage)}
            className={cn(
              "flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center rounded-ctl px-1 transition-colors duration-150 disabled:cursor-default motion-reduce:transition-none",
              active ? "bg-accent-weak" : "enabled:hover:bg-surface-2",
            )}>
            <span className={cn("t-section tabular-nums", total === 0 ? "text-fg-3" : "text-fg")}>{total}</span>
            <span className={cn("t-caption whitespace-nowrap", active ? "text-fg" : "text-fg-2")}>{B2B_STAGE_LABELS[stage]}</span>
          </button>
          </Fragment>
        );
      })}
    </div>
  );
}
