"use client";

import { EyeIcon, PencilLineIcon } from "lucide-react";
import { useState } from "react";

import { DetailSheet, StatusBadge, WidgetCard } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { AI_AGENT_LIMITS, type AiAgentKey } from "@/lib/ai-agents/contract";
import { saveAiAgentInstructionsAction } from "@/lib/platform-ai-agents-actions";

import { Markdown } from "@/components/staff/ai-agents/Markdown";
import { ActionMessage } from "@/components/staff/ai-agents/Notices";
import { useAgentsAction } from "@/components/staff/ai-agents/useAgentsAction";
import { useDirtyGuard } from "@/components/staff/ai-agents/useDirtyGuard";
import { CONFIRM_CLASS, STATIC_BAR, STICKY_BAR } from "./buttons";
import { AgentAlert } from "./NextNotices";

/** Счётчик знаков появляется, когда до предела остаётся мало: далеко от него он только шум. */
const COUNTER_FROM_SHARE = 0.9;
const SEGMENT = "rounded-ctl data-active:border-transparent";

/** Правила словами, с заголовками и списками (13.11.2026): решётки разметки на экране читались как код. */
function RulesText({ text }: Readonly<{ text: string }>) {
  return (
    // Своя прокрутка — только на широком экране: на телефоне вторая прокрутка внутри страницы обрезала текст на полуслове.
    <div className="rounded-ctl md:max-h-[60vh] md:overflow-auto" tabIndex={0} role="region" aria-label="Текст правил агента" data-testid="v3-aia-instructions-view">
      {text.trim() ? <Markdown source={text} /> : <p className="t-body-compact text-fg-2">Текста пока нет.</p>}
    </div>
  );
}

function TextSheet({ title, text }: Readonly<{ title: string; text: string }>) {
  return (
    <DetailSheet title={title} trigger={<Button variant="outline">{title}</Button>}>
      <p className="whitespace-pre-wrap break-words t-body-compact text-fg-2">{text}</p>
    </DetailSheet>
  );
}

/**
 * «Правила агента»: весь промпт агента одним полем — свой или стандартный (решение владельца 27.12.2026). Код к нему ничего не добавляет.
 * Текст показывается размеченным («Просмотр»), администратор правит его во вкладке «Править»; остальные только читают. Сохранение отправляет изменение в Claude само, «Сбросить на
 * стандартные» просит подтверждения на месте. Стандартные правила, когда их заменили, — в панели. Серверное действие то же.
 */
export function NextRules({
  agentKey, configVersion, current, isOverride, defaultText, starter, canEdit, runtimeConfigured,
}: Readonly<{ agentKey: AiAgentKey; configVersion: number; current: string; isOverride: boolean; defaultText: string; starter: string; canEdit: boolean; runtimeConfigured: boolean }>) {
  // У агента без правил поле начинается с общих правил EVO: к своему тексту их больше никто не добавит.
  const initial = current.trim() ? current : starter;
  const [value, setValue] = useState(initial);
  const [confirmReset, setConfirmReset] = useState(false);
  const [mode, setMode] = useState<"view" | "edit">(current.trim() ? "view" : "edit");
  const { state, pending, submit } = useAgentsAction(saveAiAgentInstructionsAction);
  // Сохранённый текст сменился (запись прошла) — поле показывает его.
  const [seen, setSeen] = useState(current);
  if (seen !== current) { setSeen(current); setValue(initial); }
  const hasDefault = defaultText.trim() !== "";
  const changed = value !== initial;
  useDirtyGuard(changed && canEdit);
  const save = (mode: "save" | "reset") => submit({ key: agentKey, expected_version: String(configVersion), mode, text: mode === "save" ? value : "" });
  const max = AI_AGENT_LIMITS.instructionsMaxChars;
  const nearMax = value.length >= max * COUNTER_FROM_SHARE;
  // Стандартные правила показывают, только когда свои их заменили: иначе это тот же текст, что в поле.
  const defaultSheet = isOverride && hasDefault ? <TextSheet title="Стандартные правила" text={defaultText} /> : undefined;

  return (
    <div className="grid gap-4" data-testid="v3-aia-instructions">
      {!hasDefault && !isOverride ? (
        <AgentAlert tone="warn" testId="v3-aia-no-instructions">
          {canEdit ? "Правил нет. Без них агента не включить." : "Правил нет — их пишет системный администратор."}
        </AgentAlert>
      ) : null}
      <WidgetCard
        title="Правила агента"
        // Без ключа Claude — об этом плашка над вкладками; здесь только что будет с сохранённым, и за «?».
        help={runtimeConfigured ? "Это весь промпт агента. Сохранение отправляет изменение в Claude само, если агент там уже есть." : "Это весь промпт агента. Изменение сохранится в CRM, а в Claude уйдёт после синхронизации."}
        actions={hasDefault || isOverride ? <StatusBadge label={isOverride ? "Свои правила" : "Стандартные правила EVO"} tone={isOverride ? "info" : "neutral"} /> : undefined}
        footer={defaultSheet}
      >
        {canEdit ? (
          <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); if (changed && !pending) save("save"); }}>
            <Tabs value={mode} onValueChange={(next) => setMode(next === "edit" ? "edit" : "view")}>
              {/* Переключатель в той же рамке, что вкладки агента: выбранное — нейтральной подложкой, без тёмной обводки. */}
              <TabsList variant="default" aria-label="Вид правил" className="w-fit border border-border bg-surface">
                <TabsTrigger value="view" className={SEGMENT} data-testid="v3-aia-instructions-view-tab"><EyeIcon aria-hidden="true" />Просмотр</TabsTrigger>
                <TabsTrigger value="edit" className={SEGMENT} data-testid="v3-aia-instructions-edit-tab"><PencilLineIcon aria-hidden="true" />Править</TabsTrigger>
              </TabsList>
              <TabsContent value="view" className="pt-3"><RulesText text={value} /></TabsContent>
              <TabsContent value="edit" className="grid gap-3 pt-3">
                <label htmlFor={`aia-instr-text-${agentKey}`} className="sr-only">Текст правил агента</label>
                <Textarea
                  id={`aia-instr-text-${agentKey}`}
                  value={value}
                  maxLength={max}
                  rows={18}
                  disabled={pending}
                  onChange={(event) => setValue(event.target.value)}
                  className="min-h-72"
                  placeholder="Кто агент, чем занимается, как отвечает, чего не делает…"
                  data-testid="v3-aia-instructions-text"
                />
              </TabsContent>
            </Tabs>
            {changed || nearMax ? (
              <p className="flex flex-wrap justify-between gap-2 t-meta text-fg-3">
                <span>{changed ? "Есть несохранённые изменения" : ""}</span>
                {nearMax ? <span className="tabular-nums">{value.length.toLocaleString("ru-RU")} из {max.toLocaleString("ru-RU")}</span> : null}
              </p>
            ) : null}
            {/* В «Просмотре» без правок неактивная «Сохранить» — лишняя кнопка. */}
            {mode === "edit" || changed || confirmReset ? <div className={changed ? STICKY_BAR : STATIC_BAR}>
              <Button type="submit" disabled={!changed || pending} data-testid="v3-aia-instructions-save">{pending ? "Сохраняю…" : "Сохранить"}</Button>
              {isOverride && hasDefault ? <Button type="button" variant="outline" disabled={pending} onClick={() => setConfirmReset(true)}>Сбросить на стандартные</Button> : null}
            </div> : null}
            {confirmReset ? (
              <div role="group" aria-label="Подтверждение сброса" className="rounded-card border border-border bg-surface-2 p-3">
                <p className="max-w-[60ch] t-body-compact text-fg">Свои правила будут удалены, агент вернётся к стандартным правилам EVO. Сбросить?</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button type="button" className={CONFIRM_CLASS} disabled={pending} onClick={() => { setConfirmReset(false); save("reset"); }}>Сбросить на стандартные</Button>
                  <Button type="button" variant="outline" onClick={() => setConfirmReset(false)}>Отмена</Button>
                </div>
              </div>
            ) : null}
            <ActionMessage state={state} testId="v3-aia-instructions-message" />
          </form>
        ) : (
          <RulesText text={current} />
        )}
      </WidgetCard>
    </div>
  );
}
