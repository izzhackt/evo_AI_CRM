"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";

import { useAgentsAction } from "@/components/staff/ai-agents/useAgentsAction";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { AI_AGENT_LIMITS } from "@/lib/ai-agents/contract";
import { startAiAgentRunAction } from "@/lib/platform-ai-agents-actions";
import { aiAgentHref } from "@/lib/v3/ai-agents-view";

/** Можно ли сейчас поручить агенту «Партнёры» и если нет, то почему (те же условия, что на странице агента). */
export type PartnerAgentState = Readonly<{ ready: boolean; note: string | null }>;

/**
 * «Поручить агенту» над партнёрами: тот же запуск, что в чате агента (`startAiAgentRunAction`, без прав на отправку), после
 * отправки открывается разговор запуска. Открытый партнёр уходит в поручение только своим id: имя и описание найдены в
 * интернете и могут быть чужой «командой», поэтому в текст поручения они не попадают — агент читает карточку сам.
 */
export function PartnerCommand({ agent, partner }: Readonly<{ agent: PartnerAgentState; partner: Readonly<{ id: string; name: string }> | null }>) {
  const router = useRouter();
  const fieldId = useId();
  const [text, setText] = useState("");
  const [about, setAbout] = useState(true);
  const { state, pending, submit, ready } = useAgentsAction(startAiAgentRunAction);
  useEffect(() => {
    if (state.status === "saved" && state.runId) router.push(aiAgentHref("b2b", { run: state.runId }));
  }, [state, router]);

  const context = partner && about ? partner : null;
  const value = text.trim();
  const canSend = agent.ready && ready && !pending && value.length > 0;
  const send = () => {
    if (!canSend) return;
    submit({ key: "b2b", send_authority: "0", text: context ? `Партнёр partner_id=${context.id}. ${value}` : value });
  };

  return (
    <form aria-label="Поручить агенту" className="grid gap-2 rounded-card border border-border bg-surface p-3" data-testid="v3-partner-command"
      onSubmit={(event) => { event.preventDefault(); send(); }}>
      <label className="sr-only" htmlFor={fieldId}>Поручить агенту</label>
      <div className="flex items-end gap-2">
        <Textarea id={fieldId} rows={1} value={text} maxLength={AI_AGENT_LIMITS.commandTextMaxChars - 60} readOnly={pending}
          className="field-sizing-content max-h-40 min-h-11 resize-none" data-testid="v3-partner-command-input"
          placeholder={context ? "Поручить агенту: напиши этому партнёру предложение" : "Поручить агенту: найди 20 частных школ Бишкека и подготовь предложения"}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            send();
          }} />
        <Button type="submit" disabled={!canSend}>Поручить</Button>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 t-meta text-fg-3">
        {context ? (
          <span>
            Про партнёра «{context.name}»{" "}
            <Button type="button" variant="link" className="h-auto p-0 t-meta" onClick={() => setAbout(false)}>не про него</Button>
          </span>
        ) : null}
        {agent.note ? <span role="status">{agent.note}</span> : null}
        {state.status === "failed" && state.message ? <span role="alert" className="text-danger">{state.message}</span> : null}
        <Link href={aiAgentHref("b2b")} className="ml-auto text-accent-text underline underline-offset-4">Страница агента</Link>
      </div>
    </form>
  );
}
