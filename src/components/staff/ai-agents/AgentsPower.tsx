"use client";

import { Icon } from "@/components/icons";
import { HelpTip } from "@/components/kit/HelpTip";
import { Button } from "@/components/ui/button";
import { AI_AGENTS_OFF_LINE, type AiAgentsPower } from "@/lib/ai-agents/power";
import { setAiAgentsPowerAction } from "@/lib/platform-ai-agents-actions";
import { cn } from "@/lib/utils";

import { ActionMessage } from "./Notices";
import { useAgentsAction } from "./useAgentsAction";

const WHEN = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", timeZone: "Asia/Bishkek" });

/**
 * Общий выключатель ИИ-агентов (решение владельца 28.12.2026, миграция 496): у администратора — кнопка «Выключить всех
 * агентов» и, когда выключено, строка с «Включить»; остальным — только строка, что агенты выключены. Включено и переключать
 * нечем — ничего. Что именно закрыто, решает база; в просмотре роли кнопки нет (только чтение).
 */
export function AgentsPower({ power, preview = false, className }: Readonly<{ power: AiAgentsPower | null; preview?: boolean; className?: string }>) {
  const { state, pending, submit, ready } = useAgentsAction(setAiAgentsPowerAction);
  if (!power) return null;
  const canSwitch = power.canSwitch && !preview;
  if (!power.off && !canSwitch) return null;
  const toggle = () => submit({ off: power.off ? "false" : "true" });

  if (!power.off) {
    return (
      <div className={cn("flex flex-wrap items-center justify-end gap-2", className)} data-testid="v3-aia-power">
        <ActionMessage state={state} testId="v3-aia-power-message" />
        <Button variant="outline" disabled={!ready || pending} onClick={toggle} data-testid="v3-aia-power-off">Выключить всех агентов</Button>
        <HelpTip label="Пояснение: Выключить всех агентов" align="end">
          Сотрудники не смогут пользоваться агентами и помощником в чате, а события перестанут их запускать. Настройки
          агентов сохранятся. Вы как администратор сможете проверять их вручную.
        </HelpTip>
      </div>
    );
  }
  const who = [power.changedByName, power.changedAt ? WHEN.format(new Date(power.changedAt)) : null].filter(Boolean).join(" · ");
  return (
    <div
      className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-card border border-transparent bg-warn-weak px-4 py-3 text-warn", className)}
      data-testid="v3-aia-power"
      data-aia-off
    >
      <span role="status" className="flex min-w-0 flex-[1_1_16rem] items-start gap-2 t-body-compact">
        <Icon name="alert" size={16} className="mt-0.5 shrink-0" />
        <span className="min-w-0">
          {canSwitch ? "Все ИИ-агенты выключены" : AI_AGENTS_OFF_LINE}
          {canSwitch && who ? <span className="ml-1">· {who}</span> : null}
        </span>
      </span>
      {canSwitch ? (
        <span className="flex items-center gap-2">
          <ActionMessage state={state} testId="v3-aia-power-message" />
          <Button variant="outline" className="bg-surface text-fg" disabled={!ready || pending} onClick={toggle} data-testid="v3-aia-power-on">Включить</Button>
        </span>
      ) : null}
    </div>
  );
}
