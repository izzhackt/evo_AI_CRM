"use client";

import { useRouter } from "next/navigation";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowUpIcon, LoaderCircleIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { AI_AGENT_LIMITS, type AiAgentKey } from "@/lib/ai-agents/contract";
import { startAiAgentRunAction } from "@/lib/platform-ai-agents-actions";
import { AI_AGENT_STARTERS, AI_AGENTS_IDLE, aiAgentHref, aiAgentsErrorCopy, type AiAgentsActionState } from "@/lib/v3/ai-agents-view";

import type { HubPick } from "./hub-start";
import { NextHubChips } from "./NextHubChips";
import { NextHubNote } from "./NextHubNote";

/**
 * Поле поручения на старте хаба C (холст владельца 29.11.2026): «Поручение для «агента»» — того, чья плитка выбрана; внизу
 * строка о нём (`NextHubNote`) и круглая «Поручить» — красная, когда есть что отправить, иначе нейтральная и запертая. Под
 * полем — примеры этого агента. Отправка — то же действие, что у чата агента (`startAiAgentRunAction`, без «Без черновика»):
 * создан запуск — открывается его разговор (`?run=`), отказ — словами под полем. Id запроса тот же при повторе после «Результат
 * пока неизвестен» (запуск не задвоится). Текст переживает смену агента. Enter отправляет, Shift+Enter — новая строка; на
 * сенсорном экране Enter — новая строка. В просмотре роли и агенту, который сейчас не берёт поручение, отправить нельзя.
 */
export function NextHubComposer({ pick, disabled = false }: Readonly<{ pick: HubPick; disabled?: boolean }>) {
  const router = useRouter();
  const fieldId = useId();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<Readonly<{ key: AiAgentKey; words: string }> | null>(null);
  const frozen = useRef<Readonly<{ fingerprint: string; id: string }> | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  // Текст, набранный до гидратации, лежит в поле, но не в состоянии: подхватываем его, пока они не разошлись.
  useLayoutEffect(() => {
    const typed = field.current?.value ?? "";
    if (typed) setText(typed);
  }, []);

  const value = text.trim();
  const canSend = !disabled && pick.ready && !sending && value.length > 0 && Array.from(value).length <= AI_AGENT_LIMITS.commandTextMaxChars;

  function fill(starter: string) {
    setText(starter);
    requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(starter.length, starter.length); });
  }

  async function send() {
    if (!canSend) return;
    const key = pick.key;
    setSending(true);
    setError(null);
    const fingerprint = JSON.stringify([key, value]);
    const requestId = frozen.current?.fingerprint === fingerprint ? frozen.current.id : crypto.randomUUID();
    frozen.current = { fingerprint, id: requestId };
    const form = new FormData();
    form.set("request_id", requestId);
    form.set("key", key);
    form.set("text", value);
    form.set("send_authority", "0");
    let result: AiAgentsActionState;
    try {
      result = await startAiAgentRunAction(AI_AGENTS_IDLE, form);
    } catch {
      result = { status: "failed", code: "unavailable", message: aiAgentsErrorCopy("unavailable"), requestId };
    }
    if (result.status === "saved" && result.runId) {
      router.push(aiAgentHref(key, { run: result.runId }));
      return;
    }
    if (result.code !== "unavailable") frozen.current = null;
    setSending(false);
    setError({ key, words: result.message ?? aiAgentsErrorCopy(result.code) });
  }

  return (
    <div className="mt-4 flex w-full flex-col items-center @2xl:mt-5" data-testid="v3-aia-composer">
      <form
        aria-label="Поручение агенту"
        onSubmit={(event) => { event.preventDefault(); void send(); }}
        className="v3-aia-composer flex w-full flex-col rounded-[22px] border border-border bg-surface focus-within:border-control-edge has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-focus-ring @2xl:rounded-3xl"
      >
        <label className="sr-only" htmlFor={fieldId}>Поручение агенту «{pick.title}»</label>
        <Textarea
          id={fieldId}
          ref={field}
          rows={2}
          value={text}
          maxLength={AI_AGENT_LIMITS.commandTextMaxChars}
          readOnly={sending}
          placeholder={`Поручение для «${pick.title}»`}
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
          className="field-sizing-content max-h-60 min-h-[4.125rem] resize-none rounded-none rounded-t-[22px] border-0 bg-transparent px-[1.125rem] pt-4 pb-0.5 text-[17px] leading-6 hover:bg-transparent @2xl:min-h-20 @2xl:rounded-t-3xl @2xl:px-6 @2xl:pt-5 @2xl:pb-1 @2xl:text-lg @2xl:leading-7"
        />
        <div className="flex items-center justify-between gap-3 ps-[1.125rem] pe-2 pt-1 pb-2 @2xl:ps-6 @2xl:pe-2.5 @2xl:pt-1.5 @2xl:pb-2.5">
          <NextHubNote pick={pick} />
          <Button type="submit" size="icon" aria-label="Поручить" aria-busy={sending || undefined} disabled={!canSend} className="v3-aia-pill" data-testid="v3-aia-hub-send">
            {sending ? <LoaderCircleIcon aria-hidden="true" className="size-5 motion-safe:animate-spin" /> : <ArrowUpIcon aria-hidden="true" className="size-5" strokeWidth={2} />}
          </Button>
        </div>
      </form>
      <NextHubChips starters={AI_AGENT_STARTERS[pick.key]} onPick={fill} />
      {error?.key === pick.key ? <p role="alert" className="mt-2 px-1 text-center t-body-compact text-danger" data-testid="v3-aia-hub-error">{error.words}</p> : null}
    </div>
  );
}
