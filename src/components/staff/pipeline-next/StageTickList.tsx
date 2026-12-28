"use client";

import type { StageTickRow } from "@/components/staff/pipeline-next/pipeline-stage-view";
import { Checkbox } from "@/components/ui/checkbox";
import type { StageTick } from "@/lib/v3/pipeline-stage-ticks";

/** Отмечены не все: черта, а не галочка (как у «вся колонка» рассылки). */
const MIXED = "data-[state=indeterminate]:border-fg data-[state=indeterminate]:[&_svg]:hidden data-[state=indeterminate]:before:absolute data-[state=indeterminate]:before:h-0.5 data-[state=indeterminate]:before:w-2.5 data-[state=indeterminate]:before:bg-fg";
const ROW = "flex min-h-11 cursor-pointer items-center gap-3 px-3 t-body-compact text-fg";

/**
 * «Этап» галочками, как в фильтре amoCRM (владелец 28.12.2026): строка на этап в его цвете, сверху — снять всё или отметить рабочие.
 * Цвет — `--sales-tone` по `data-stage` (staff.css), тот же, что линия в шапке колонки; слово этапа в строке есть всегда.
 */
export function StageTickList({ rows, onToggle, onToggleAll }: Readonly<{
  rows: readonly StageTickRow[];
  onToggle: (key: StageTick) => void;
  onToggleAll: () => void;
}>) {
  const chosen = rows.filter((row) => row.checked).length;
  return (
    <div role="group" aria-label="Этап" data-testid="v3-pipeline-stage-ticks">
      <label className={`${ROW} hover:bg-surface-2`}>
        <Checkbox checked={chosen === 0 ? false : chosen === rows.length ? true : "indeterminate"} onCheckedChange={onToggleAll} className={MIXED} />
        {chosen === 0 ? "Отметить рабочие этапы" : "Снять выделение"}
      </label>
      <ul className="overflow-hidden rounded-ctl border border-border">
        {rows.map((row) => (
          <li key={row.key} data-stage={row.key} className="v3-sales-row border-b border-border last:border-b-0">
            <label className={ROW}>
              <Checkbox checked={row.checked} onCheckedChange={() => onToggle(row.key)} className="border-fg" />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{row.title}</span>
              {row.count !== null ? <span className="tabular-nums">{row.count}</span> : null}
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}
