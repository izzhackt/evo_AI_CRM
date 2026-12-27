"use client";

import { useState } from "react";

import { ActionMessage } from "@/components/staff/ai-agents/Notices";
import { useAgentsAction } from "@/components/staff/ai-agents/useAgentsAction";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { AiBrainReaderKey, AiBrainSwitchState } from "@/lib/ai-agents/brain";
import { setAiAgentBrainAction } from "@/lib/platform-ai-agents-actions";

import { useBrainChanged } from "./useBrainUndo";

/**
 * «Агент видит»: одно нажатие — одна запись. Что будет, говорит подсказка, что изменилось — плашка с «Отменить» (`what`), а у выключенного
 * стоит слово «скрыто». Показ оптимистичный и возвращается, если запись не прошла (отказ — словами). Закрыта папка выше — переключатель заперт.
 */
export function BrainSwitch({ reader, state: { kind, ref, visible, locked }, label, what = null, word = false }: Readonly<{
  reader: AiBrainReaderKey;
  state: AiBrainSwitchState;
  label: string;
  /** Как назвать это в плашке «Отменить»; `null` — плашки нет (список агентов в панели говорит сам за себя). */
  what?: string | null;
  /** Слово «скрыто» рядом с выключенным; у запертого всё сказано над списком. */
  word?: boolean;
}>) {
  const changed = useBrainChanged();
  const { state, pending, submit, ready } = useAgentsAction(async (previous, form) => {
    const answer = await setAiAgentBrainAction(previous, form);
    if (what !== null && answer.status === "saved") changed({ reader, kind, ref, what, visible: form.get("visible") === "true" });
    return answer;
  });
  const [shown, setShown] = useState(visible);
  const [server, setServer] = useState(visible);
  if (server !== visible) { setServer(visible); setShown(visible); }
  const [handled, setHandled] = useState(state);
  if (handled !== state) {
    setHandled(state);
    if (state.status === "failed") setShown(visible);
  }
  function toggle(next: boolean) {
    if (!ready || pending) return;
    setShown(next);
    submit({ key: reader, kind, ref, visible: String(next) });
  }
  const on = shown && !locked;
  return (
    <span className="ml-auto flex flex-col items-end gap-1">
      <span className="flex items-center gap-2.5">
        {word && !on && !locked ? <span aria-hidden="true" className="t-meta text-fg-3">скрыто</span> : null}
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex">
              <Switch aria-label={label} checked={on} disabled={locked} aria-disabled={pending || undefined} onCheckedChange={toggle} data-testid="v3-aia-brain-switch" data-ref={ref} />
            </span>
          </TooltipTrigger>
          <TooltipContent>{locked ? "Сначала включите папку выше" : on ? "Выключить: агент перестанет это видеть" : "Включить: агент снова это увидит"}</TooltipContent>
        </Tooltip>
      </span>
      {state.status === "failed" ? <ActionMessage state={state} testId="v3-aia-brain-failed" /> : null}
    </span>
  );
}
