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

/** Человек что-то делает на экране: несохранённое письмо или открытое окно. Уводить его сейчас нельзя. */
const occupied = () => Boolean(document.querySelector("form[data-unsaved]"))
  || Array.from(document.querySelectorAll('[role="dialog"]')).some((dialog) => dialog.getClientRects().length > 0);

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
  const runId = state.status === "saved" ? state.runId ?? null : null;
  // Отправленное уходит из поля сразу: второе нажатие не заведёт ещё один платный запуск.
  const [sentRun, setSentRun] = useState<string | null>(null);
  if (runId !== sentRun) {
    setSentRun(runId);
    if (runId) {
      setText("");
      setAboutId(null);
    }
  }
  // Разговор агента открываем сами, только если этим ничего не теряется; иначе остаётся ссылка под полем.
  useEffect(() => {
    if (runId && !occupied()) router.push(aiAgentHref("b2b", { run: runId }));
  }, [runId, router]);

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
  const done = runId !== null && !value && !pending;
  // Что видно и без фокуса: почему нельзя поручить, ход отправки, итог, ошибка и начатый текст.
  const always = Boolean(agent.note || failed || pending || done || value);

  return (
    <form ref={form} aria-label="Поручить агенту" className="grid gap-2 p-3" data-testid="v3-partner-command" onFocus={() => setOpen(true)}
      onSubmit={(event) => { event.preventDefault(); send(); }}>
      <label className="sr-only" htmlFor={fieldId}>Поручить агенту</label>
      <div className="flex items-end gap-2">
        <Textarea id={fieldId} rows={1} value={text} maxLength={AI_AGENT_LIMITS.commandTextMaxChars - 60} readOnly={pending || !agent.ready}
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
        {done ? (
          <>
            <span role="status">Отправлено.</span>
            <Link href={aiAgentHref("b2b", { run: runId })} className="text-accent-text underline underline-offset-4">Открыть разговор</Link>
          </>
        ) : null}
        {agent.note ? <span role="status">{agent.note}</span> : null}
        {/* Причину и ход работы смотрят там; у работающего агента без сбоев ссылка только под «?». */}
        {agent.note || failed ? <Link href={aiAgentHref("b2b")} className="text-accent-text underline underline-offset-4">Страница агента</Link> : null}
        {partner ? (
          // Отметка появляется вместе с текстом; место под неё держится, пока поле раскрыто, чтобы оно не прыгало под руками.
          <label className={cn("min-h-11 w-full items-center gap-2", value ? "flex" : open ? "invisible flex" : "hidden")}>
            <Checkbox checked={aboutId === partner.id} onCheckedChange={(checked) => setAboutId(checked === true ? partner.id : null)} />
            <span className="min-w-0 break-words">Про партнёра: {partner.name}</span>
          </label>
        ) : null}
      </div>
    </form>
  );
}
