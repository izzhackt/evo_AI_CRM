"use client";

import { ArrowUpIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

import { useAgentsAction } from "@/components/staff/ai-agents/useAgentsAction";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { AI_AGENT_LIMITS } from "@/lib/ai-agents/contract";
import { withAiAgentPartner } from "@/lib/ai-agents/partner-context";
import { startAiAgentRunAction } from "@/lib/platform-ai-agents-actions";
import { aiAgentHref } from "@/lib/v3/ai-agents-view";
import { cn } from "@/lib/utils";

/** Можно ли сейчас поручить агенту «Партнёры» и если нет, то почему (те же условия, что на странице агента). */
export type PartnerAgentState = Readonly<{ ready: boolean; note: string | null }>;

/**
 * «Поручить агенту» под списком: тот же запуск, что в чате агента (`startAiAgentRunAction`, без прав на отправку), после
 * отправки открывается разговор запуска. Поручение общее; «про открытого партнёра» человек отмечает сам. Тогда уходит
 * только id: имя и описание найдены в интернете и могут быть чужой «командой», агент читает карточку сам.
 */
export function PartnerCommand({ agent, partner }: Readonly<{ agent: PartnerAgentState; partner: Readonly<{ id: string; name: string }> | null }>) {
  const router = useRouter();
  const fieldId = useId();
  const form = useRef<HTMLFormElement>(null);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [aboutId, setAboutId] = useState<string | null>(null);
  const { state, pending, submit, ready } = useAgentsAction(startAiAgentRunAction);
  useEffect(() => {
    if (state.status === "saved" && state.runId) router.push(aiAgentHref("b2b", { run: state.runId }));
  }, [state, router]);

  // Сворачиваем по щелчку мимо, а не по уходу фокуса: фокус уходит уже на нажатии, поле сжималось бы,
  // строки и кнопки выезжали бы из-под курсора, и щелчок пропадал.
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (form.current && !event.composedPath().includes(form.current)) setOpen(false); };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [open]);

  const value = text.trim();
  const canSend = agent.ready && ready && !pending && value.length > 0;
  const send = () => {
    if (!canSend) return;
    submit({ key: "b2b", send_authority: "0", text: partner && aboutId === partner.id ? withAiAgentPartner(partner.id, value) : value });
  };
  const failed = state.status === "failed" ? state.message : null;
  // Что видно и без фокуса: почему нельзя поручить, ход отправки, ошибка и начатый текст.
  const always = Boolean(agent.note || failed || pending || value);

  return (
    <form ref={form} aria-label="Поручить агенту" className="grid gap-2 p-3" data-testid="v3-partner-command" onFocus={() => setOpen(true)}
      onSubmit={(event) => { event.preventDefault(); send(); }}>
      <label className="sr-only" htmlFor={fieldId}>Поручить агенту</label>
      <div className="flex items-end gap-2">
        <Textarea id={fieldId} rows={1} value={text} maxLength={AI_AGENT_LIMITS.commandTextMaxChars - 60} readOnly={pending}
          className={cn("field-sizing-content max-h-40 resize-none", open ? "min-h-24" : "min-h-11")} placeholder="Поручить агенту"
          data-testid="v3-partner-command-input" onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            send();
          }} />
        <Button type="submit" variant="outline" size="icon" aria-label="Поручить" title="Поручить" disabled={!canSend}>
          <ArrowUpIcon aria-hidden="true" />
        </Button>
      </div>
      <div className={cn("flex-wrap items-center gap-x-3 gap-y-1 t-meta text-fg-2", open || always ? "flex" : "hidden")}>
        {failed ? <span role="alert" className="text-danger">{failed}</span> : null}
        {pending ? <span role="status">Отправляем…</span> : null}
        {agent.note ? <span role="status">{agent.note}</span> : null}
        {partner ? (
          <label className={cn("min-h-11 w-full items-center gap-2", open || value ? "flex" : "hidden")}>
            <Checkbox checked={aboutId === partner.id} onCheckedChange={(checked) => setAboutId(checked === true ? partner.id : null)} />
            <span className="min-w-0 break-words">Про партнёра: {partner.name}</span>
          </label>
        ) : null}
        <Link href={aiAgentHref("b2b")} className="text-accent-text underline underline-offset-4">Страница агента</Link>
      </div>
    </form>
  );
}
