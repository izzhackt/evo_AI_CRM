"use client";

import Link from "next/link";
import { useRef, useState } from "react";

import { StatusBadge } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { AiAgentKey } from "@/lib/ai-agents/contract";
import { updateAiAgentAction } from "@/lib/platform-ai-agents-actions";
import { aiAgentHref } from "@/lib/v3/ai-agents-view";

import { ActionMessage } from "@/components/staff/ai-agents/Notices";
import { useAgentsAction } from "@/components/staff/ai-agents/useAgentsAction";
import { CONFIRM_CLASS } from "./buttons";

const AUTO_COPY = {
  send: {
    hint: "Агент сам пишет клиентам и студентам без одобрения",
    confirm: "Агент начнёт сам писать клиентам и студентам без вашего одобрения. Политика конфиденциальности пока говорит, что ИИ клиентам не пишет. Включить?",
  },
  // Агент «Партнёры (B2B)» сам никому не пишет (своей почты нет, отправка из WhatsApp закрыта решением владельца), поэтому
  // «Авто» у него — только ежедневный запуск по расписанию.
  schedule: {
    hint: "Каждый день сам ищет партнёров и готовит черновики; отправляете вы",
    confirm: "Каждый день в 9:00 агент сам ищет партнёров и готовит черновики, в пределах суточного лимита расходов. Отправляете вы. Включить?",
  },
} as const;
const B2B_DAILY_CRON = "0 9 * * *";

/**
 * «Включён» и «Авто» в шапке страницы агента — единственное место, где они есть; та же логика, что у
 * `AgentSwitches` прежнего вида, на переключателе набора. Меняет только системный администратор, остальные видят
 * состояние словом. «Авто» включается через подтверждение под переключателем (агент начнёт сам писать клиентам; у B2B —
 * сам работать каждый день), выключается сразу. У выключенного агента «Авто» не горит и не включается (он ничего не пишет;
 * база при выключении сама снимает «Авто»). Без правил «Включён» заперт и ведёт к их написанию. Показ оптимистичный и
 * возвращается на значение сервера, если запись не прошла; «Сохранено» не пишется — отказ и предупреждение говорятся
 * словами.
 */
export function NextAgentSwitches({
  agentKey,
  enabled,
  autoSend,
  scheduleCron,
  configVersion,
  hasInstructions,
  canEdit,
}: Readonly<{
  agentKey: AiAgentKey; enabled: boolean; autoSend: boolean; scheduleCron: string | null; configVersion: number; hasInstructions: boolean; canEdit: boolean;
}>) {
  const scheduled = agentKey === "b2b";
  const autoOn = scheduled ? scheduleCron !== null : autoSend;
  const copy = scheduled ? AUTO_COPY.schedule : AUTO_COPY.send;
  const [enabledLocal, setEnabledLocal] = useState(enabled);
  const [autoLocal, setAutoLocal] = useState(autoOn);
  const [confirming, setConfirming] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const autoRef = useRef<HTMLButtonElement>(null);
  const { state, pending, submit } = useAgentsAction(updateAiAgentAction);

  // Значения сервера приходят после записи (revalidate): когда они сменились или запись не прошла, показ возвращается к ним.
  const [server, setServer] = useState({ enabled, autoOn });
  if (server.enabled !== enabled || server.autoOn !== autoOn) {
    setServer({ enabled, autoOn });
    setEnabledLocal(enabled);
    setAutoLocal(autoOn);
  }
  const [handled, setHandled] = useState(state);
  if (handled !== state) {
    setHandled(state);
    if (state.status === "failed") { setEnabledLocal(enabled); setAutoLocal(autoOn); setConfirming(false); }
  }

  const write = (patch: Record<string, unknown>) => submit({ key: agentKey, expected_version: String(configVersion), patch: JSON.stringify(patch) });
  const lockedEnable = !enabledLocal && !hasInstructions;

  function toggleEnabled(next: boolean) {
    if (!canEdit || pending || (next && !hasInstructions)) return;
    setEnabledLocal(next);
    if (!next) { setAutoLocal(false); setConfirming(false); }
    write({ enabled: next });
  }

  const autoPatch = (next: boolean) => (scheduled ? { scheduleCron: next ? B2B_DAILY_CRON : null } : { autoSend: next });

  function toggleAuto(next: boolean) {
    if (!canEdit || pending || (next && !enabledLocal)) return;
    if (!next) { setAutoLocal(false); setConfirming(false); write(autoPatch(false)); return; }
    setConfirming(true);
    requestAnimationFrame(() => confirmRef.current?.focus());
  }

  if (!canEdit) {
    return (
      <div className="flex flex-wrap items-center gap-2" data-testid="v3-aia-switches-header">
        <span data-testid="v3-aia-switch-enabled-readonly"><StatusBadge label={enabled ? "Включён" : "Выключен"} tone={enabled ? "ok" : "neutral"} /></span>
        {enabled && autoOn ? <span data-testid="v3-aia-switch-auto-readonly"><StatusBadge label="Авто: вкл" tone="warn" title={copy.hint} /></span> : null}
      </div>
    );
  }

  const notable = state.status === "failed" || state.code !== null || (state.warnings?.length ?? 0) > 0;
  return (
    <div className="flex flex-col gap-2 sm:items-end" data-testid="v3-aia-switches-header">
      {/* Телефон: две равные половины карточки шапки через волосяную черту, подпись слева, переключатель у правого края половины; подпись нажимается. */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 max-sm:items-stretch max-sm:gap-x-0">
        <div className="inline-flex items-center gap-2 max-sm:flex-[1_1_8rem] max-sm:flex-wrap max-sm:gap-y-0 max-sm:pr-4">
          <Label htmlFor={`aia-sw-enabled-${agentKey}`} className="max-sm:min-h-11 max-sm:flex-1">Включён</Label>
          <Switch id={`aia-sw-enabled-${agentKey}`} checked={enabledLocal} aria-disabled={pending || lockedEnable || undefined} onCheckedChange={toggleEnabled} data-testid="v3-aia-switch-enabled" />
          {lockedEnable ? (
            <Link href={aiAgentHref(agentKey, { tab: "instructions" })} className="inline-flex min-h-11 items-center rounded-nav t-meta text-fg underline underline-offset-4 max-sm:basis-full" data-testid="v3-aia-switch-needs-instructions">
              Сначала напишите правила
            </Link>
          ) : null}
        </div>
        <div className="inline-flex items-center gap-2 max-sm:flex-[1_1_8rem] max-sm:items-start max-sm:border-l max-sm:border-border max-sm:pl-4">
          <Label htmlFor={`aia-sw-auto-${agentKey}`} title={copy.hint} className="max-sm:min-h-11 max-sm:flex-1">Авто</Label>
          <Switch ref={autoRef} id={`aia-sw-auto-${agentKey}`} className="max-sm:mt-2.5" checked={enabledLocal && autoLocal} aria-disabled={pending || !enabledLocal || undefined} onCheckedChange={toggleAuto} data-testid="v3-aia-switch-auto" />
        </div>
      </div>
      {confirming ? (
        <div role="group" aria-labelledby={`aia-auto-confirm-${agentKey}`} className="max-w-md rounded-card border border-border bg-surface-2 p-3 max-sm:mb-2" data-testid="v3-aia-auto-confirm">
          <p id={`aia-auto-confirm-${agentKey}`} className="t-body-compact text-fg">{copy.confirm}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button ref={confirmRef} className={CONFIRM_CLASS} onClick={() => { setConfirming(false); setAutoLocal(true); write(autoPatch(true)); }}>Включить Авто</Button>
            <Button variant="outline" onClick={() => { setConfirming(false); requestAnimationFrame(() => autoRef.current?.focus()); }}>Отмена</Button>
          </div>
        </div>
      ) : null}
      {notable ? <ActionMessage state={state} testId="v3-aia-switch-message" /> : null}
    </div>
  );
}
