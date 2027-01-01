"use client";

import Link from "next/link";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { B2B_CHANNEL_LABELS, type B2bChat } from "@/lib/v3/b2b";
import { buildV3InboxHref } from "@/lib/v3/inbox-href";
import { salesStage } from "@/lib/sales-pipeline-steps";

import { useB2bCommand } from "./useB2bCommand";

/** Чат с номера или ника партнёра, который ещё не отнесён: решает человек, поэтому строка видна сразу, а не в карточке. */
export function UnclaimedChats({ partnerId, chats, readOnly }: Readonly<{ partnerId: string; chats: readonly B2bChat[]; readOnly: boolean }>) {
  const { run, busy, message, setMessage } = useB2bCommand();
  const [doing, setDoing] = useState<string | null>(null);
  const unclaimed = chats.filter((chat) => !chat.linked);
  if (unclaimed.length === 0 && !message) return null;
  return (
    <div className="t-body-compact grid gap-2 border-b border-border bg-surface px-5 py-2 text-fg-2">
      {unclaimed.map((chat) => {
        const stage = chat.leadStage ? salesStage(chat.leadStage) : null;
        return (
          <div key={chat.conversationId} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className="min-w-0 flex-1">
              Есть чат {B2B_CHANNEL_LABELS[chat.channel]}{" "}
              <Link className="break-all text-accent-text underline underline-offset-4"
                href={buildV3InboxHref({ conversationId: chat.conversationId, filters: { query: null, sort: "newest" } })}>
                {chat.label ?? "без номера"}
              </Link>
              {stage ? `, в воронке: ${stage}` : ""}
            </p>
            {readOnly ? null : (
              <Button variant="outline" disabled={busy}
                onClick={() => { setDoing(chat.conversationId); run("chat.claim", { partnerId, conversationId: chat.conversationId }, (result) => {
                  if (result.leadKept) setMessage("Чат отнесён. Лид уже в работе: закрыть его решает человек в воронке.");
                  else if (result.leadClosed) setMessage("Чат отнесён. Новый лид продаж с этого чата закрыт и не считается в отчётах.");
                  else if (result.leadNotClosed) setMessage("Чат отнесён, но новый лид закрыть не удалось: он остаётся в воронке и в отчётах.");
                }); }}>
                {busy && doing === chat.conversationId ? "Записываем…" : "Это партнёр"}
              </Button>
            )}
          </div>
        );
      })}
      {message ? <p role="status">{message}</p> : null}
    </div>
  );
}
