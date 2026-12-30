"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import type { AgentProposalView } from "@/lib/v3/agent-proposal-view";
import { agentProposalWords as words } from "@/lib/v3/wording";

import { AgentProposalRow } from "./AgentProposalRow";

/** Текстовая кнопка факта (как «Задать шаг»): 44 px по высоте, подчёркнута. */
const TRIGGER = "inline-flex min-h-11 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg";

/**
 * «Предложения агента: N» в шапке дела и панель с решениями. Пока предложений нет, ничего не рисуется; сбой чтения сказан
 * словами. После решения страница перечитывается, а панель остаётся открытой с итогом.
 */
export function AgentProposals({ studentCaseId, proposals, unread, today, editable }: Readonly<{
  studentCaseId: string;
  proposals: readonly AgentProposalView[];
  unread: boolean;
  today: string;
  editable: boolean;
}>) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [decided, setDecided] = useState<readonly string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const shown = proposals.filter((proposal) => !decided.includes(proposal.id));

  if (unread) return <p role="status" className="t-body-compact text-fg-2" data-testid="v3-agent-proposals-unread">{words.unread}</p>;
  if (!open && shown.length === 0) return null;

  return (
    <Sheet open={open} onOpenChange={(next) => { setOpen(next); if (!next) setMessage(null); }}>
      <SheetTrigger className={`${TRIGGER} self-start`} data-testid="v3-agent-proposals-open">
        {shown.length ? `${words.title}: ${shown.length}` : words.title}
      </SheetTrigger>
      <SheetContent className="gap-0 data-[side=right]:sm:max-w-lg" data-testid="v3-agent-proposals-sheet">
        <SheetHeader>
          <SheetTitle>{words.title}</SheetTitle>
          <SheetDescription className="sr-only">{words.description}</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 pt-4 pb-5" tabIndex={0} role="region" aria-label={words.title}>
          {message ? <p role="status" className="t-body-compact text-ok">{message}</p> : null}
          {shown.length ? (
            <ul className="flex flex-col gap-3">
              {shown.map((proposal) => (
                <AgentProposalRow key={proposal.id} proposal={proposal} studentCaseId={studentCaseId} today={today} editable={editable}
                  onDecided={(id, text) => { setDecided((all) => [...all, id]); setMessage(text); router.refresh(); }} />
              ))}
            </ul>
          ) : <p className="t-body-compact text-fg-2">{words.done}</p>}
        </div>
      </SheetContent>
    </Sheet>
  );
}
