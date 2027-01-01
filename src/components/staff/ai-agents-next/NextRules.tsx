"use client";

import { EyeIcon, PencilLineIcon } from "lucide-react";
import { useDeferredValue, useRef, useState } from "react";

import { StatusBadge, WidgetCard } from "@/components/kit";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { AI_AGENT_LIMITS, type AiAgentKey } from "@/lib/ai-agents/contract";
import { saveAiAgentInstructionsAction } from "@/lib/platform-ai-agents-actions";
import { cn } from "@/lib/utils";
import { markdownHeadings } from "@/lib/v3/ai-agents-view";

import { Markdown } from "@/components/staff/ai-agents/Markdown";
import { useAgentsAction } from "@/components/staff/ai-agents/useAgentsAction";
import { useDirtyGuard } from "@/components/staff/ai-agents/useDirtyGuard";
import { AgentAlert } from "./NextNotices";
import { NextRulesBar } from "./NextRulesBar";
import { NextRulesToc, tocSections } from "./NextRulesToc";
import { RulesCompare, RulesDisclosure, RulesText } from "./NextRulesViews";
import { headingInView, scrollFieldToLine } from "./rules-field";

const SEGMENT = "flex-1 rounded-ctl data-active:border-transparent";
// Две колонки, когда блоку есть куда (от 48rem): слева переключатель и разделы, они остаются на виду, а текст листается вместе со страницей.
// Колонка прилипает на 72px — это `scroll-padding-top` страницы: выше него фокус на вкладке сам прокручивал страницу.
const COLUMNS = "grid gap-4 @3xl:grid-cols-[16rem_minmax(0,1fr)] @3xl:gap-8";
// С вкладкой «Отличия» колонка шире, а значки убраны: в 16rem три вкладки не помещались и крайняя уезжала за край.
const THREE = "@3xl:grid-cols-[18rem_minmax(0,1fr)]";
const SIDE = "flex min-w-0 flex-col gap-3 @3xl:sticky @3xl:top-[72px] @3xl:max-h-[calc(100dvh-72px-1rem)] @3xl:self-start";

/**
 * «Правила агента»: правила агента одним полем — свои или стандартные (решение владельца 27.12.2026). К ним код всегда добавляет общие
 * запреты (план владельца 01.01.2027): они свёрнуты над текстом. Текст показывается размеченным («Просмотр»), администратор правит
 * его во вкладке «Править»; остальные только читают. Свои правила сравниваются со стандартными во вкладке «Отличия». Слева разделы
 * (27.12.2026): по ним переходят и в тексте, и в поле. Сохранение отправляет изменение в Claude само, «Сбросить на стандартные» просит
 * подтверждения на месте. Серверное действие то же.
 */
export function NextRules({
  agentKey, configVersion, current, isOverride, defaultText, starter, prohibitions, canEdit, runtimeConfigured,
}: Readonly<{ agentKey: AiAgentKey; configVersion: number; current: string; isOverride: boolean; defaultText: string; starter: string; prohibitions: string; canEdit: boolean; runtimeConfigured: boolean }>) {
  // У агента без правил поле начинается с общих правил EVO: к своему тексту их больше никто не добавит.
  const initial = current.trim() ? current : starter;
  const [value, setValue] = useState(initial);
  const [mode, setMode] = useState<"view" | "edit" | "diff">(current.trim() ? "view" : "edit");
  const { state, pending, submit } = useAgentsAction(saveAiAgentInstructionsAction);
  // Сохранённый текст сменился (запись прошла) — поле показывает его.
  const [seen, setSeen] = useState(current);
  if (seen !== current) { setSeen(current); setValue(initial); }
  const hasDefault = defaultText.trim() !== "";
  const canCompare = isOverride && hasDefault;
  // Вкладки, которой больше нет (правила сбросили на стандартные), не остаётся выбранной.
  const shown = (mode === "diff" && !canCompare) || (mode === "edit" && !canEdit) ? "view" : mode;
  const changed = value !== initial;
  useDirtyGuard(changed && canEdit);
  const save = (kind: "save" | "reset") => submit({ key: agentKey, expected_version: String(configVersion), mode: kind, text: kind === "save" ? value : "" });

  const idPrefix = `aia-rules-${agentKey}`;
  const sections = tocSections(markdownHeadings(useDeferredValue(canEdit ? value : current)));
  const field = useRef<HTMLTextAreaElement | null>(null);
  // «Править» открывается там же, где читали: строка запоминается, пока поля ещё нет, и применяется, когда оно появилось
  // (вкладка монтирует его не в том же кадре, что переключение).
  const wanted = useRef<number | null>(null);
  const mountField = (node: HTMLTextAreaElement | null) => {
    field.current = node;
    if (!node || wanted.current === null) return;
    scrollFieldToLine(node, wanted.current);
    wanted.current = null;
  };
  const changeMode = (next: string) => {
    wanted.current = next === "edit" ? headingInView(idPrefix) : null;
    setMode(next === "edit" || next === "diff" ? next : "view");
  };
  const banned = (
    <RulesDisclosure label="Общие запреты" note="добавляются к правилам всегда" testId="v3-aia-prohibitions">
      <Markdown source={prohibitions} headingIdPrefix={`aia-prohibitions-${agentKey}`} />
    </RulesDisclosure>
  );
  const segment = cn(SEGMENT, canCompare && "px-1.5");
  const icon = (Icon: typeof EyeIcon) => (canCompare ? null : <Icon aria-hidden="true" />);
  const tabs = (
    <Tabs value={shown} onValueChange={changeMode} className={cn(COLUMNS, canCompare && THREE)}>
      <div className={SIDE}>
        {/* Переключатель в той же рамке, что вкладки агента: выбранное — нейтральной подложкой, без тёмной обводки. */}
        <TabsList variant="default" aria-label="Вид правил" className={cn("w-full shrink-0 border border-border bg-surface", canCompare && "grid grid-flow-col auto-cols-fr")}>
          <TabsTrigger value="view" className={segment} data-testid="v3-aia-instructions-view-tab">{icon(EyeIcon)}Просмотр</TabsTrigger>
          {canEdit ? <TabsTrigger value="edit" className={segment} data-testid="v3-aia-instructions-edit-tab">{icon(PencilLineIcon)}Править</TabsTrigger> : null}
          {canCompare ? <TabsTrigger value="diff" className={segment} data-testid="v3-aia-instructions-diff-tab">Отличия</TabsTrigger> : null}
        </TabsList>
        {shown === "diff" ? null : <NextRulesToc sections={sections} idPrefix={idPrefix} onPick={shown === "edit" ? (line) => scrollFieldToLine(field.current, line) : undefined} />}
      </div>
      <div className="grid min-w-0 content-start gap-3">
        {banned}
        <TabsContent value="view"><RulesText text={canEdit ? value : current} idPrefix={idPrefix} /></TabsContent>
        {canEdit ? (
          <TabsContent value="edit">
            <label htmlFor={`aia-instr-text-${agentKey}`} className="sr-only">Текст правил агента</label>
            <Textarea
              ref={mountField}
              id={`aia-instr-text-${agentKey}`}
              value={value}
              maxLength={AI_AGENT_LIMITS.instructionsMaxChars}
              disabled={pending}
              onChange={(event) => setValue(event.target.value)}
              // Поле растёт по тексту: внутри него ничего не прокручивается. Атрибут держит запас прокрутки под «Сохранить».
              className="field-sizing-content min-h-[70dvh]"
              data-aia-rules-editor=""
              placeholder="Кто агент, чем занимается, как отвечает, чего не делает…"
              data-testid="v3-aia-instructions-text"
            />
          </TabsContent>
        ) : null}
        {canCompare ? <TabsContent value="diff"><RulesCompare standard={defaultText} own={current} unsaved={changed} idPrefix={`aia-standard-${agentKey}`} /></TabsContent> : null}
        {/* В «Просмотре» без правок неактивная «Сохранить» — лишняя кнопка. */}
        {canEdit && (shown === "edit" || changed || state.status !== "idle") ? <NextRulesBar changed={changed} pending={pending} length={value.length} canReset={isOverride && hasDefault} state={state} onReset={() => save("reset")} /> : null}
      </div>
    </Tabs>
  );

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
        help={runtimeConfigured ? "CRM сама отправляет в Claude эти правила и общие запреты, а открытый чат берёт новые правила со следующего сообщения." : "Изменение сохранится в CRM и уйдёт в Claude вместе с общими запретами, когда будет задан ключ."}
        actions={hasDefault || isOverride ? <StatusBadge label={isOverride ? "Свои правила" : "Стандартные правила EVO"} tone={isOverride ? "info" : "neutral"} /> : undefined}
        bodyClassName="@container"
      >
        {canEdit ? (
          <form onSubmit={(event) => { event.preventDefault(); if (changed && !pending) save("save"); }}>{tabs}</form>
        ) : canCompare ? tabs : (
          <div className={cn(sections.length > 0 && COLUMNS)}>
            {sections.length > 0 ? <div className={SIDE}><NextRulesToc sections={sections} idPrefix={idPrefix} /></div> : null}
            <div className="grid min-w-0 content-start gap-3">
              {banned}
              <RulesText text={current} idPrefix={idPrefix} />
            </div>
          </div>
        )}
      </WidgetCard>
    </div>
  );
}
