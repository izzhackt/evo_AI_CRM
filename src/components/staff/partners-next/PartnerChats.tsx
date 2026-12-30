"use client";

import Link from "next/link";

import { Button } from "@/components/ui/button";
import { B2B_CHANNEL_LABELS, type B2bChat } from "@/lib/v3/b2b";
import { buildV3InboxHref } from "@/lib/v3/inbox-href";
import { salesStage } from "@/lib/sales-pipeline-steps";

import { useB2bCommand } from "./useB2bCommand";

/** Чаты WhatsApp и Instagram партнёра; чат с его номера или ника, который ещё не отнесён, можно отнести. */
export function PartnerChats({ partnerId, chats, readOnly }: Readonly<{ partnerId: string; chats: readonly B2bChat[]; readOnly: boolean }>) {
  const { run, busy, message, setMessage } = useB2bCommand();
  if (chats.length === 0) return null;
  return (
    <ul className="grid gap-2" aria-label="Чаты партнёра">
      {chats.map((chat) => {
        const stage = chat.leadStage ? salesStage(chat.leadStage) : null;
        return (
          <li key={chat.conversationId} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Link className="t-label text-accent-text underline underline-offset-4"
              href={buildV3InboxHref({ conversationId: chat.conversationId, filters: { query: null, sort: "newest" } })}>
              Чат {[B2B_CHANNEL_LABELS[chat.channel], chat.label].filter(Boolean).join(" ")}
            </Link>
            {chat.linked && chat.excluded ? <span className="t-body-compact text-fg-3">клиент: его сообщений здесь нет</span> : null}
            {chat.linked ? null : (
              <>
                <span className="t-body-compact text-fg-3">
                  с этого номера или ника{stage ? ` · в воронке: ${stage}` : ""}
                </span>
                {readOnly ? null : (
                  <Button variant="outline" disabled={busy}
                    onClick={() => run("chat.claim", { partnerId, conversationId: chat.conversationId }, (result) => {
                      if (result.leadKept) setMessage("Чат отнесён. Лид уже в работе: закрыть его решает человек в воронке.");
                      else if (result.leadClosed) setMessage("Чат отнесён. Новый лид продаж с этого чата закрыт и не считается в отчётах.");
                    })}>
                    Это партнёр
                  </Button>
                )}
              </>
            )}
          </li>
        );
      })}
      {message ? <li role="status" className="t-body-compact text-fg-2">{message}</li> : null}
    </ul>
  );
}
