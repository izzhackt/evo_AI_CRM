"use client";

import { EyeIcon, PencilLineIcon } from "lucide-react";
import { useDeferredValue, useRef, useState } from "react";

import { DetailSheet, StatusBadge, WidgetCard } from "@/components/kit";
import { Button } from "@/components/ui/button";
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
import { headingInView, scrollFieldToLine } from "./rules-field";

const SEGMENT = "flex-1 rounded-ctl data-active:border-transparent";
// Две колонки, когда блоку есть куда (от 48rem): слева переключатель и разделы, они остаются на виду, а текст листается вместе со страницей.
// Колонка прилипает на 72px — это `scroll-padding-top` страницы: выше него фокус на вкладке сам прокручивал страницу.
const COLUMNS = "grid gap-4 @3xl:grid-cols-[16rem_minmax(0,1fr)] @3xl:gap-8";
const SIDE = "flex min-w-0 flex-col gap-3 @3xl:sticky @3xl:top-[72px] @3xl:max-h-[calc(100dvh-72px-1rem)] @3xl:self-start";

/** Правила словами, с заголовками и списками (13.11.2026): решётки разметки на экране читались как код. Своей прокрутки нет (27.12.2026). */
function RulesText({ text, idPrefix }: Readonly<{ text: string; idPrefix: string }>) {
  return (
    <div className="min-w-0" role="region" aria-label="Текст правил агента" data-testid="v3-aia-instructions-view">
      {text.trim() ? <Markdown source={text} headingIdPrefix={idPrefix} /> : <p className="t-body-compact text-fg-2">Текста пока нет.</p>}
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
 * Текст показывается размеченным («Просмотр»), администратор правит его во вкладке «Править»; остальные только читают. Слева разделы
 * (27.12.2026): по ним переходят и в тексте, и в поле. Сохранение отправляет изменение в Claude само, «Сбросить на стандартные» просит
 * подтверждения на месте. Стандартные правила, когда их заменили, — в панели. Серверное действие то же.
 */
export function NextRules({
  agentKey, configVersion, current, isOverride, defaultText, starter, canEdit, runtimeConfigured,
}: Readonly<{ agentKey: AiAgentKey; configVersion: number; current: string; isOverride: boolean; defaultText: string; starter: string; canEdit: boolean; runtimeConfigured: boolean }>) {
  // У агента без правил поле начинается с общих правил EVO: к своему тексту их больше никто не добавит.
  const initial = current.trim() ? current : starter;
  const [value, setValue] = useState(initial);
  const [mode, setMode] = useState<"view" | "edit">(current.trim() ? "view" : "edit");
  const { state, pending, submit } = useAgentsAction(saveAiAgentInstructionsAction);
  // Сохранённый текст сменился (запись прошла) — поле показывает его.
  const [seen, setSeen] = useState(current);
  if (seen !== current) { setSeen(current); setValue(initial); }
  const hasDefault = defaultText.trim() !== "";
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
    setMode(next === "edit" ? "edit" : "view");
  };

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
        help={runtimeConfigured ? "Это весь промпт агента. CRM сама отправляет сохранённое в Claude, а открытый чат берёт новые правила со следующего сообщения." : "Это весь промпт агента. Изменение сохранится в CRM и уйдёт в Claude само, когда будет задан ключ."}
        actions={hasDefault || isOverride ? (
          <>
            <StatusBadge label={isOverride ? "Свои правила" : "Стандартные правила EVO"} tone={isOverride ? "info" : "neutral"} />
            {/* Стандартные правила показывают, только когда свои их заменили: иначе это тот же текст, что в поле. */}
            {isOverride && hasDefault ? <TextSheet title="Стандартные правила" text={defaultText} /> : null}
          </>
        ) : undefined}
        bodyClassName="@container"
      >
        {canEdit ? (
          <form onSubmit={(event) => { event.preventDefault(); if (changed && !pending) save("save"); }}>
            <Tabs value={mode} onValueChange={changeMode} className={COLUMNS}>
              <div className={SIDE}>
                {/* Переключатель в той же рамке, что вкладки агента: выбранное — нейтральной подложкой, без тёмной обводки. */}
                <TabsList variant="default" aria-label="Вид правил" className="w-full shrink-0 border border-border bg-surface">
                  <TabsTrigger value="view" className={SEGMENT} data-testid="v3-aia-instructions-view-tab"><EyeIcon aria-hidden="true" />Просмотр</TabsTrigger>
                  <TabsTrigger value="edit" className={SEGMENT} data-testid="v3-aia-instructions-edit-tab"><PencilLineIcon aria-hidden="true" />Править</TabsTrigger>
                </TabsList>
                <NextRulesToc sections={sections} idPrefix={idPrefix} onPick={mode === "edit" ? (line) => scrollFieldToLine(field.current, line) : undefined} />
              </div>
              <div className="grid min-w-0 content-start gap-3">
                <TabsContent value="view"><RulesText text={value} idPrefix={idPrefix} /></TabsContent>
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
                {/* В «Просмотре» без правок неактивная «Сохранить» — лишняя кнопка. */}
                {mode === "edit" || changed || state.status !== "idle" ? <NextRulesBar changed={changed} pending={pending} length={value.length} canReset={isOverride && hasDefault} state={state} onReset={() => save("reset")} /> : null}
              </div>
            </Tabs>
          </form>
        ) : (
          <div className={cn(sections.length > 0 && COLUMNS)}>
            {sections.length > 0 ? <div className={SIDE}><NextRulesToc sections={sections} idPrefix={idPrefix} /></div> : null}
            <RulesText text={current} idPrefix={idPrefix} />
          </div>
        )}
      </WidgetCard>
    </div>
  );
}
