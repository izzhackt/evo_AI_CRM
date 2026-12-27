"use client";

import { QUEUE_CONFIRM } from "@/components/staff/queue/queue-buttons";
import { Button } from "@/components/ui/button";

import { useBroadcast } from "./broadcast-context";
import { skippedCounts } from "./broadcast-model";
import { notSentWords } from "./broadcast-words";

/**
 * Полоса выбора внизу экрана (как у массовых действий очереди): сколько выбрано и «Написать». Тёмная кнопка — красная на
 * странице одна.
 */
export function BroadcastBar() {
  const broadcast = useBroadcast();
  if (!broadcast?.picks.picking) return null;
  const { selection, eligibility, retry, clear, openPanel } = broadcast.picks;
  const count = selection.picked.size;
  const notSent = notSentWords(skippedCounts(selection));
  return (
    <div className="v3-bulk-dock sticky z-30 bg-bg pt-2 pb-3">
      <div role="region" aria-label="Выбор для рассылки" data-testid="v3-broadcast-bar"
        className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-ctl border border-border bg-surface px-3 py-2 shadow-evo-lg">
        <p aria-live="polite" className="t-item tabular-nums text-fg">Выбрано: {count}</p>
        {eligibility.status === "loading" ? <p className="t-body-compact text-fg-2">Проверяем, кому можно писать…</p>
          : eligibility.status === "failed" ? (
            <p role="alert" className="flex flex-wrap items-center gap-2 t-body-compact text-danger">
              Не получилось проверить, кому можно писать.
              <Button type="button" variant="outline" onClick={() => void retry()}>Повторить</Button>
            </p>
          )
          : notSent ? <p className="t-body-compact tabular-nums text-fg-2">{notSent}</p>
          : count === 0 ? <p className="t-body-compact text-fg-3">Отметьте людей на карточках или всю колонку галочкой.</p> : null}
        <div className="ms-auto flex items-center gap-2">
          {count > 0 ? <Button type="button" variant="ghost" onClick={clear}>Снять выбор</Button> : null}
          <button type="button" className={QUEUE_CONFIRM} disabled={count === 0} onClick={openPanel} data-testid="v3-broadcast-write">Написать</button>
        </div>
      </div>
    </div>
  );
}
