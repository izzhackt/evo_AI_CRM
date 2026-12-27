"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { ActionMessage } from "@/components/staff/ai-agents/Notices";
import { AI_AGENT_LIMITS } from "@/lib/ai-agents/contract";
import { cn } from "@/lib/utils";
import type { AiAgentsActionState } from "@/lib/v3/ai-agents-view";

import { CONFIRM_CLASS, STATIC_BAR, STICKY_BAR } from "./buttons";

/** Счётчик знаков появляется, когда до предела остаётся мало: далеко от него он только шум. */
const COUNTER_FROM_SHARE = 0.9;

/**
 * «Сохранить» и «Сбросить на стандартные» под полем правил. Пока есть правки или итог сохранения, панель прилипает к
 * нижнему краю: поле растёт по тексту, и конец формы может быть далеко.
 */
export function NextRulesBar({ changed, pending, length, canReset, state, onReset }: Readonly<{
  changed: boolean; pending: boolean; length: number; canReset: boolean; state: AiAgentsActionState; onReset: () => void;
}>) {
  const [confirming, setConfirming] = useState(false);
  const max = AI_AGENT_LIMITS.instructionsMaxChars;
  return (
    // Прилипшая панель шире поля на кольцо фокуса, иначе оно выглядывает по бокам.
    <div className={changed || state.status !== "idle" ? cn(STICKY_BAR, "-mx-2 bg-surface px-2") : STATIC_BAR}>
      <Button type="submit" disabled={!changed || pending} data-testid="v3-aia-instructions-save">{pending ? "Сохраняю…" : "Сохранить"}</Button>
      {canReset ? <Button type="button" variant="outline" disabled={pending} onClick={() => setConfirming(true)}>Сбросить на стандартные</Button> : null}
      {changed ? <p className="t-meta text-fg-3">Есть несохранённые изменения</p> : null}
      {length >= max * COUNTER_FROM_SHARE ? <p className="ml-auto t-meta tabular-nums text-fg-3">{length.toLocaleString("ru-RU")} из {max.toLocaleString("ru-RU")}</p> : null}
      {confirming ? (
        <div role="group" aria-label="Подтверждение сброса" className="basis-full rounded-card border border-border bg-surface-2 p-3">
          <p className="max-w-[60ch] t-body-compact text-fg">Свои правила будут удалены, агент вернётся к стандартным правилам EVO. Сбросить?</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" className={CONFIRM_CLASS} disabled={pending} onClick={() => { setConfirming(false); onReset(); }}>Сбросить на стандартные</Button>
            <Button type="button" variant="outline" onClick={() => setConfirming(false)}>Отмена</Button>
          </div>
        </div>
      ) : (
        // Отказ виден, пока не сохранят; «сохранено» — пока поле не тронули снова.
        !changed || state.status === "failed" ? <ActionMessage state={state} testId="v3-aia-instructions-message" /> : null
      )}
    </div>
  );
}
