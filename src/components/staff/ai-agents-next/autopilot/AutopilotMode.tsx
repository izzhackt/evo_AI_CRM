"use client";

import { useRef, useState } from "react";

import { StatusBadge } from "@/components/kit";
import { Button } from "@/components/ui/button";
import {
  AI_AGENT_AUTOPILOT_MODE_LABELS,
  AI_AGENT_AUTOPILOT_MODES,
  type AiAgentAutopilotKey,
  type AiAgentAutopilotMode,
} from "@/lib/ai-agents/autopilot";
import { setAiAgentAutopilotAction } from "@/lib/platform-ai-agents-actions";
import { cn } from "@/lib/utils";

import { ActionMessage } from "@/components/staff/ai-agents/Notices";
import { useAgentsAction } from "@/components/staff/ai-agents/useAgentsAction";
import { CONFIRM_CLASS } from "@/components/staff/ai-agents-next/buttons";

const CONFIRM_TEXT = "Агент сам напомнит студентам о документах в Портале (в рабочее время, не чаще раза в 3 дня и не больше трёх "
  + "раз подряд) и поставит задачи кураторам. Напоминание — готовый текст, только тем, кто дал согласие на ИИ. Подачу, оплату "
  + "и визу делают люди. Включить?";

/** Переключатель авторежима. «Включён» — через подтверждение; «Выключен» останавливает сразу. Не администратор видит слово. */
export function AutopilotMode({ agentKey, mode, canEdit }: Readonly<{ agentKey: AiAgentAutopilotKey; mode: AiAgentAutopilotMode; canEdit: boolean }>) {
  const [confirming, setConfirming] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const { state, pending, submit, ready } = useAgentsAction(setAiAgentAutopilotAction);
  if (!canEdit) return <StatusBadge label={AI_AGENT_AUTOPILOT_MODE_LABELS[mode]} tone={mode === "on" ? "ok" : "neutral"} />;

  const choose = (next: AiAgentAutopilotMode) => {
    // «Выключен» отправляется всегда: на странице может быть старое состояние, а это кнопка остановки.
    if ((next === mode && next !== "off") || pending || !ready) return;
    if (next !== "on") { setConfirming(false); submit({ key: agentKey, mode: next }); return; }
    setConfirming(true);
    requestAnimationFrame(() => confirmRef.current?.focus());
  };

  return (
    <div className="flex flex-col items-end gap-2" data-testid="v3-aia-autopilot-mode">
      <div role="group" aria-label="Режим авторежима" className="flex flex-wrap gap-1">
        {AI_AGENT_AUTOPILOT_MODES.map((item) => (
          <Button key={item} variant="outline" size="sm" aria-pressed={mode === item} aria-disabled={pending || undefined}
            className={cn(mode === item && "border-fg bg-surface-2 font-semibold")} onClick={() => choose(item)}>
            {AI_AGENT_AUTOPILOT_MODE_LABELS[item]}
          </Button>
        ))}
      </div>
      {confirming ? (
        <div role="group" aria-label="Подтверждение" className="max-w-md rounded-card border border-border bg-surface-2 p-3 text-left" data-testid="v3-aia-autopilot-confirm">
          <p className="t-body-compact text-fg">{CONFIRM_TEXT}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button ref={confirmRef} className={CONFIRM_CLASS} onClick={() => { setConfirming(false); submit({ key: agentKey, mode: "on" }); }}>Включить</Button>
            <Button variant="outline" onClick={() => setConfirming(false)}>Отмена</Button>
          </div>
        </div>
      ) : null}
      {state.status === "failed" ? <ActionMessage state={state} testId="v3-aia-autopilot-message" /> : null}
    </div>
  );
}
