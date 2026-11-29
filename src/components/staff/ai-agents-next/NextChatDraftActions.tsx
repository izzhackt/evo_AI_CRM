"use client";

import type { ReactNode } from "react";

import { CopyTextButton } from "@/components/staff/ai-agents/CopyTextButton";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Цель нажатия 44 px; на компьютере рисуется пилюля 36 px (холст «Чат C v2»), на телефоне — во всю высоту цели. */
const BUTTON = "group/btn relative h-11 min-w-0 justify-start border-0 bg-transparent px-0 hover:bg-transparent active:scale-100 disabled:bg-transparent";
const FACE = "inline-flex h-11 w-full items-center justify-center whitespace-nowrap rounded-full px-4 t-label transition-colors motion-reduce:transition-none md:h-9";
const DARK = `${FACE} bg-fg text-surface group-hover/btn:bg-fg-2 group-disabled/btn:bg-surface-2 group-disabled/btn:text-fg-3`;
const GHOST = `${FACE} border border-border-strong bg-surface text-fg group-hover/btn:border-control-edge group-hover/btn:bg-surface-2 group-disabled/btn:text-fg-3`;

function Action({ tone, label, who, disabled, onClick, testId, className }: Readonly<{
  tone: "dark" | "ghost"; label: ReactNode; who: string; disabled: boolean; onClick: () => void; testId: string; className?: string;
}>) {
  return (
    <Button type="button" variant="ghost" className={cn(BUTTON, className)} disabled={disabled} onClick={onClick} data-testid={testId}>
      <span className={tone === "dark" ? DARK : GHOST}>{label}<span className="sr-only">: {who}</span></span>
    </Button>
  );
}

/**
 * Решение по черновику прямо в чате: «Одобрить и отправить» (тёмная), «Изменить» (текст правится на месте; повторное нажатие
 * отменяет правку) и «Отклонить» — то же действие `decideAiAgentDraftAction`, что во вкладке «На одобрение». WhatsApp только на
 * чтение (Wazzup): главное — «Скопировать текст», «Одобрить» остаётся. Телефон: «Одобрить» во всю ширину, под ней две.
 */
export function NextChatDraftActions({ who, text, pending, editing, receiveOnly, onApprove, onEdit, onDiscard }: Readonly<{
  who: string;
  text: string;
  pending: boolean;
  editing: boolean;
  receiveOnly: boolean;
  onApprove: () => void;
  onEdit: () => void;
  onDiscard: () => void;
}>) {
  return (
    <div className="grid grid-cols-2 gap-2 md:-my-1 md:flex md:flex-wrap md:items-center md:gap-x-2 md:gap-y-0">
      {receiveOnly ? <span className="col-span-2 md:col-auto"><CopyTextButton text={text} /></span> : null}
      <Action
        tone={receiveOnly ? "ghost" : "dark"} who={who} disabled={pending || !text.trim()} onClick={onApprove} testId="v3-aia-approve"
        label={pending ? "Отправляю…" : "Одобрить и отправить"} className="col-span-2 md:col-auto"
      />
      <Action tone="ghost" who={who} disabled={pending} onClick={onEdit} testId="v3-aia-edit" label={editing ? "Отменить правку" : "Изменить"} />
      <Action tone="ghost" who={who} disabled={pending} onClick={onDiscard} testId="v3-aia-discard" label="Отклонить" />
    </div>
  );
}
