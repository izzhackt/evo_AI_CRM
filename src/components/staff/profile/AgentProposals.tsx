"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";

import type { AgentProposalView } from "@/lib/v3/agent-proposal-view";
import { agentProposalWords as words } from "@/lib/v3/wording";

import { AgentProposalRow } from "./AgentProposalRow";

/** Текстовая кнопка факта (как «Задать шаг»): 44 px по высоте, подчёркнута. */
const TRIGGER = "inline-flex min-h-11 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg";

/**
 * «Предложения агента: N» в шапке дела; решения раскрываются тут же, под строкой, в основной колонке: без правой панели
 * (замечание владельца 01.01.2027). Пока предложений нет, ничего не рисуется; сбой чтения сказан словами. После решения
 * страница перечитывается, а список остаётся открытым с итогом.
 */
export function AgentProposals({ studentCaseId, proposals, unread, today, editable }: Readonly<{
  studentCaseId: string;
  proposals: readonly AgentProposalView[];
  unread: boolean;
  today: string;
  editable: boolean;
}>) {
  const router = useRouter();
  const listId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [decided, setDecided] = useState<readonly string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const shown = proposals.filter((proposal) => !decided.includes(proposal.id));

  if (unread) return <p role="status" className="t-body-compact text-fg-2" data-testid="v3-agent-proposals-unread">{words.unread}</p>;
  // После решения кнопка остаётся и в свёрнутом виде: иначе фокус пропал бы вместе с ней.
  if (!open && shown.length === 0 && decided.length === 0) return null;

  return (
    <div className="flex flex-col">
      <button ref={toggle} type="button" aria-expanded={open} aria-controls={listId} className={`${TRIGGER} self-start`}
        onClick={() => { setOpen((value) => !value); setMessage(null); }} data-testid="v3-agent-proposals-open">
        {shown.length ? `${words.title}: ${shown.length}` : words.title}
      </button>
      <div id={listId} hidden={!open}>
        <div className="flex max-w-[44rem] flex-col gap-3 pb-2" data-testid="v3-agent-proposals-list">
          {message ? <p role="status" className="t-body-compact text-ok">{message}</p> : null}
          {shown.length ? (
            <ul className="flex flex-col gap-3 border-s-2 border-border ps-3">
              {shown.map((proposal) => (
                <AgentProposalRow key={proposal.id} proposal={proposal} studentCaseId={studentCaseId} today={today} editable={editable}
                  // Кнопка решения пропадает вместе со строкой: фокус возвращается к «Предложения агента».
                  onDecided={(id, text) => { setDecided((all) => [...all, id]); setMessage(text); toggle.current?.focus(); router.refresh(); }} />
              ))}
            </ul>
          ) : <p className="t-body-compact text-fg-2">{words.done}</p>}
        </div>
      </div>
    </div>
  );
}
