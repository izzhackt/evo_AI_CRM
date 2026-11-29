"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

import { Textarea } from "@/components/ui/textarea";
import { AI_AGENT_LIMITS, type AiAgentKey } from "@/lib/ai-agents/contract";
import { startAiAgentRunAction } from "@/lib/platform-ai-agents-actions";
import { AI_AGENT_STARTERS, AI_AGENTS_IDLE, aiAgentHref, aiAgentsErrorCopy, type AiAgentsActionState } from "@/lib/v3/ai-agents-view";

import type { HubPick } from "./hub-start";
import { NextHubChips } from "./NextHubChips";
import { NextHubFoot } from "./NextHubFoot";
import { NextHubMention } from "./NextHubMention";
import { hasFinePointer } from "./pointer";

/** Отступ первой строки до замера упоминания: 14 px текста, «@» и «×» — около 62 px. После гидратации поле меряет его само. */
const guess = (words: string) => `${Math.round(Array.from(words).length * 8.1 + 62)}px`;

/**
 * Поле поручения на старте хаба C (холст P3 «Премиум», выбор владельца 29.11.2026): в левом верхнем углу — упоминание
 * выбранного агента «@ Агент ×» (`NextHubMention`, «×» снимает выбор; у роли с одним агентом `onClear` нет — одна подпись),
 * текст начинается за ним; внизу «Авто вкл» и беда агента (`NextHubFoot`; поле ссылается на них `aria-describedby`) и круглая
 * «Поручить». Под полем — примеры этого агента. Отправка — то же действие, что у чата агента (`startAiAgentRunAction`, без «Без
 * черновика»): создан запуск — открывается его разговор (`?run=`), отказ — словами под полем. Id запроса тот же при повторе после
 * «Результат пока неизвестен» (запуск не задвоится). Текст переживает смену агента. Enter отправляет, Shift+Enter — новая
 * строка; на сенсорном экране Enter — новая строка. Агент не выбран, просмотр роли или агент сейчас не берёт поручение —
 * отправить нельзя. Старт открывается с курсором в поле, если есть мышь или тачпад (`hasFinePointer`); тихие ссылки сверху
 * в порядке Tab остаются перед плитками и полем.
 */
export function NextHubComposer({ pick, onClear, disabled = false }: Readonly<{ pick: HubPick | null; onClear?: () => void; disabled?: boolean }>) {
  const router = useRouter();
  const [fieldId, autoId, troubleId] = [useId(), useId(), useId()];
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<Readonly<{ key: AiAgentKey; words: string }> | null>(null);
  const [indent, setIndent] = useState<number | null>(null);
  const frozen = useRef<Readonly<{ fingerprint: string; id: string }> | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const mention = useRef<HTMLSpanElement>(null);
  const composing = useRef(false);
  const opened = useRef(false);
  // Текст, набранный до гидратации, лежит в поле, но не в состоянии: подхватываем его, пока они не разошлись.
  useLayoutEffect(() => {
    const typed = field.current?.value ?? "";
    if (typed) setText(typed);
  }, []);
  // Первая строка начинается за упоминанием: его ширина меняется с агентом и порогом телефона (короткое имя).
  useLayoutEffect(() => {
    const node = mention.current;
    if (!node) { setIndent(null); return; }
    const measure = () => setIndent(node.offsetWidth + 8);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [pick?.key]);
  // Старт открылся — курсор в поле (один раз, и только если поручить можно): набирать можно сразу.
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    if (!disabled && pick?.ready && hasFinePointer()) field.current?.focus({ preventScroll: true });
  }, [disabled, pick?.ready]);

  const value = text.trim();
  const canSend = !disabled && !!pick?.ready && !sending && value.length > 0 && Array.from(value).length <= AI_AGENT_LIMITS.commandTextMaxChars;
  const described = [pick?.auto ? autoId : null, pick?.note ? troubleId : null].filter(Boolean).join(" ") || undefined;

  function fill(starter: string) {
    setText(starter);
    requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(starter.length, starter.length); });
  }

  async function send() {
    if (!canSend || !pick) return;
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

  const style = (pick
    ? indent === null ? { "--aia-ind": guess(pick.short), "--aia-ind-wide": guess(pick.title) } : { textIndent: indent }
    : { textIndent: 0 }) as CSSProperties;
  return (
    <div className="v3-aia-field mt-6 flex w-full max-w-[49rem] flex-col items-center @2xl:mt-8" data-testid="v3-aia-composer">
      <form
        aria-label="Поручение агенту"
        onSubmit={(event) => { event.preventDefault(); void send(); }}
        className="v3-aia-composer flex w-full flex-col rounded-[28px] border border-border bg-surface focus-within:border-control-edge has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-focus-ring"
      >
        <div className="relative px-4 pt-2 @2xl:px-6 @2xl:pt-[1.125rem]">
          {pick ? <NextHubMention ref={mention} pick={pick} onClear={onClear} /> : null}
          <label className="sr-only" htmlFor={fieldId}>{pick ? `Поручение агенту «${pick.title}»` : "Поручение: сначала выберите агента"}</label>
          <Textarea
            id={fieldId}
            ref={field}
            rows={1}
            value={text}
            maxLength={AI_AGENT_LIMITS.commandTextMaxChars}
            readOnly={sending}
            placeholder={pick ? "Текст поручения" : "Выберите агента"}
            aria-describedby={described}
            style={style}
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
            className="field-sizing-content max-h-60 min-h-11 resize-none rounded-none border-0 bg-transparent px-0 py-1.5 text-base leading-8 [text-indent:var(--aia-ind,0)] hover:bg-transparent focus-visible:outline-none @2xl:min-h-[4.75rem] @2xl:text-xl @2xl:leading-8 @2xl:[text-indent:var(--aia-ind-wide,0)]"
          />
        </div>
        <NextHubFoot pick={pick} autoId={autoId} troubleId={troubleId} sending={sending} canSend={canSend} />
      </form>
      {pick ? <NextHubChips starters={AI_AGENT_STARTERS[pick.key]} onPick={fill} /> : null}
      {pick && error?.key === pick.key ? <p role="alert" className="mt-2 px-1 text-center t-body-compact text-danger" data-testid="v3-aia-hub-error">{error.words}</p> : null}
    </div>
  );
}
