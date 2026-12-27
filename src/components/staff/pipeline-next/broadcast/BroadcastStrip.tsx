"use client";

import { progressOf } from "@/components/staff/blocks/progress";

import { useBroadcast } from "./broadcast-context";
import { isOver } from "./broadcast-model";
import { holdWords, stripTitle } from "./broadcast-words";
import { BroadcastStripActions } from "./BroadcastStripActions";

/** Ход рассылки над доской: сколько ушло и ответили, почему стоит, пауза и стоп. Законченную закрывают кнопкой. */
export function BroadcastStrip() {
  const broadcast = useBroadcast();
  const current = broadcast?.run.current;
  if (!broadcast || !current) return null;
  const { run } = broadcast;
  const { sent, failed, unknown, skipped } = current.counts;
  const progress = progressOf(sent, current.total);
  const hold = current.status === "finished" || !run.state ? null : holdWords(current.holdReason, run.state);
  return (
    <section aria-label="Ход рассылки" data-testid="v3-broadcast-strip"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card border border-border bg-surface px-3 py-2">
      <div className="grid min-w-0 flex-1 basis-80 gap-1">
        <p aria-live="polite" className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="t-item [overflow-wrap:anywhere] text-fg">{stripTitle(current)}</span>
          {/* Числа переносятся все вместе, а не по одному. */}
          <span className="flex flex-wrap items-baseline gap-x-2 t-body-compact tabular-nums text-fg-2">
            <span>отправлено {sent} из {current.total} · ответы: {current.replied}</span>
            {failed ? <span className="text-danger">не отправлено: {failed}</span> : null}
            {unknown ? <span className="text-warn">без подтверждения: {unknown}</span> : null}
            {/* Без этого числа не сходятся: в «из N» входят и те, кому не отправляли (нет чата, тот же чат, стоп). */}
            {skipped ? <span>пропущено: {skipped}</span> : null}
          </span>
        </p>
        {progress && !isOver(current) ? (
          <span className="v3-progress" aria-hidden="true">
            <span className="v3-progress-track"><span className="v3-progress-fill" style={{ width: `${progress.percent}%` }} /></span>
          </span>
        ) : null}
        {hold ? <p className={hold.problem ? "t-meta text-danger" : "t-meta text-fg-2"}>{hold.text}</p> : null}
      </div>
      <BroadcastStripActions status={current.status} />
      {run.error ? <p role="alert" className="basis-full t-body-compact text-danger">{run.error}</p> : null}
    </section>
  );
}
