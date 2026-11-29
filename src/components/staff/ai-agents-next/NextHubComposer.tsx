"use client";

import { useRouter } from "next/navigation";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowUpIcon, LoaderCircleIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { AI_AGENT_LIMITS } from "@/lib/ai-agents/contract";
import { startAiAgentRunAction } from "@/lib/platform-ai-agents-actions";
import { AI_AGENT_STARTERS, AI_AGENTS_IDLE, aiAgentHref, aiAgentsErrorCopy, type AiAgentsActionState } from "@/lib/v3/ai-agents-view";

import type { HubOption } from "./hub-model";
import { NextHubChips } from "./NextHubChips";
import { NextHubTile } from "./NextHubParts";

/**
 * «Что поручить?» на хабе v2 (холст владельца 27.11.2026): поле, примеры выбранного агента, «Кому поручить» — только агенты
 * роли, готовые к запуску, — и красная круглая «Поручить». Отправка — то же действие, что у чата агента
 * (`startAiAgentRunAction`, без «Без черновика»): создан запуск — открывается его разговор в чате агента (`?run=`), отказ —
 * словами под полем. Id запроса тот же при повторе после «Результат пока неизвестен» (запуск не задвоится). Enter отправляет,
 * Shift+Enter — новая строка; на сенсорном экране Enter — новая строка. В просмотре роли отправить нельзя.
 */
export function NextHubComposer({ options, disabled = false }: Readonly<{ options: readonly HubOption[]; disabled?: boolean }>) {
  const router = useRouter();
  const fieldId = useId();
  const selectId = useId();
  const [key, setKey] = useState(options[0]?.key);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const frozen = useRef<Readonly<{ fingerprint: string; id: string }> | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  // Текст, набранный до гидратации, лежит в поле, но не в состоянии: подхватываем его, пока они не разошлись.
  useLayoutEffect(() => {
    const typed = field.current?.value ?? "";
    if (typed) setText(typed);
  }, []);

  const selected = options.find((option) => option.key === key) ?? options[0];
  if (!selected) return null;
  const value = text.trim();
  const canSend = !disabled && !sending && value.length > 0 && Array.from(value).length <= AI_AGENT_LIMITS.commandTextMaxChars;

  function pick(starter: string) {
    setText(starter);
    requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(starter.length, starter.length); });
  }

  async function send() {
    if (!canSend || !selected) return;
    setSending(true);
    setError(null);
    const fingerprint = JSON.stringify([selected.key, value]);
    const requestId = frozen.current?.fingerprint === fingerprint ? frozen.current.id : crypto.randomUUID();
    frozen.current = { fingerprint, id: requestId };
    const form = new FormData();
    form.set("request_id", requestId);
    form.set("key", selected.key);
    form.set("text", value);
    form.set("send_authority", "0");
    let result: AiAgentsActionState;
    try {
      result = await startAiAgentRunAction(AI_AGENTS_IDLE, form);
    } catch {
      result = { status: "failed", code: "unavailable", message: aiAgentsErrorCopy("unavailable"), requestId };
    }
    if (result.status === "saved" && result.runId) {
      router.push(aiAgentHref(selected.key, { run: result.runId }));
      return;
    }
    if (result.code !== "unavailable") frozen.current = null;
    setSending(false);
    setError(result.message ?? aiAgentsErrorCopy(result.code));
  }

  return (
    <div className="grid gap-3" data-testid="v3-aia-composer">
      <form
        aria-label="Поручение агенту"
        onSubmit={(event) => { event.preventDefault(); void send(); }}
        className="v3-aia-composer flex flex-col rounded-[20px] border border-border bg-surface focus-within:border-control-edge has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-focus-ring"
      >
        <label className="sr-only" htmlFor={fieldId}>Поручение агенту</label>
        <Textarea
          id={fieldId}
          ref={field}
          rows={1}
          value={text}
          maxLength={AI_AGENT_LIMITS.commandTextMaxChars}
          readOnly={sending}
          placeholder="Что поручить?"
          data-composer-input=""
          data-testid="v3-aia-hub-input"
          onChange={(event) => setText(event.target.value)}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={() => { composing.current = false; }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || composing.current || event.keyCode === 229) return;
            if (event.key !== "Enter" || event.shiftKey || event.altKey) return;
            const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
            if (coarse && !event.ctrlKey && !event.metaKey) return;
            event.preventDefault();
            void send();
          }}
          className="field-sizing-content max-h-60 min-h-[3.25rem] resize-none rounded-none rounded-t-[20px] border-0 bg-transparent pt-3.5 pr-4 pb-1 pl-[1.125rem] text-[17px] leading-6 hover:bg-transparent @2xl:min-h-[4.875rem] @2xl:pt-[1.375rem] @2xl:pr-6 @2xl:pb-0.5 @2xl:pl-[1.875rem] @2xl:text-lg @2xl:leading-7"
        />
        <NextHubChips starters={AI_AGENT_STARTERS[selected.key]} onPick={pick} />
        <div className="flex items-center justify-between gap-2 px-2 pt-0.5 pb-2 @2xl:gap-3 @2xl:border-t @2xl:border-border @2xl:ps-[1.125rem] @2xl:pe-3 @2xl:pt-2.5 @2xl:pb-3">
          <span className="relative min-w-0">
            <label className="sr-only" htmlFor={selectId}>Кому поручить</label>
            <NextHubTile glyph={selected.glyph} mini className="pointer-events-none absolute start-2 top-2.5 z-10" />
            <NativeSelect
              id={selectId}
              value={selected.key}
              disabled={sending}
              data-testid="v3-aia-hub-agent"
              onChange={(event) => setKey(options.find((option) => option.key === event.target.value)?.key ?? selected.key)}
              className="v3-aia-pill h-11 max-w-full border-0 bg-bg pr-9 pl-10 text-sm font-medium text-fg hover:bg-surface-2"
            >
              {options.map((option) => <option key={option.key} value={option.key}>{option.title}</option>)}
            </NativeSelect>
          </span>
          <Button type="submit" size="icon" aria-label="Поручить" aria-busy={sending || undefined} disabled={!canSend} className="v3-aia-pill" data-testid="v3-aia-hub-send">
            {sending ? <LoaderCircleIcon aria-hidden="true" className="size-5 motion-safe:animate-spin" /> : <ArrowUpIcon aria-hidden="true" className="size-5" strokeWidth={2} />}
          </Button>
        </div>
      </form>
      <NextHubChips starters={AI_AGENT_STARTERS[selected.key]} onPick={pick} phone />
      {error ? <p role="alert" className="px-1 t-body-compact text-danger" data-testid="v3-aia-hub-error">{error}</p> : null}
    </div>
  );
}
