import Link from "next/link";

import { B2B_CHANNEL_LABELS, type B2bChat } from "@/lib/v3/b2b";
import { buildV3InboxHref } from "@/lib/v3/inbox-href";

import { ChannelMark } from "./PartnerIcons";
import { PartnerSection } from "./PartnerSection";

/** Чаты партнёра со ссылкой в Inbox. Неотнесённые показывает строка над перепиской (`UnclaimedChats`). */
export function PartnerChats({ chats }: Readonly<{ chats: readonly B2bChat[] }>) {
  const linked = chats.filter((chat) => chat.linked);
  if (linked.length === 0) return null;
  return (
    <PartnerSection id="b2b-chats" title="Чаты">
      <ul className="grid gap-3">
        {linked.map((chat) => (
          <li key={chat.conversationId} className="flex items-start gap-2.5">
            <span className="mt-0.5"><ChannelMark channel={chat.channel} /></span>
            <div className="t-body-compact grid min-w-0 flex-1 justify-items-start gap-1">
              <Link className="break-all text-accent-text underline underline-offset-4"
                href={buildV3InboxHref({ conversationId: chat.conversationId, filters: { query: null, sort: "newest" } })}>
                {chat.label ?? `Чат ${B2B_CHANNEL_LABELS[chat.channel]}`}
              </Link>
              {chat.excluded ? <span className="text-fg-2">{chat.leftPartnership ? "лид не в «Сотрудничестве»" : "клиент"}: его сообщений здесь нет</span> : null}
            </div>
          </li>
        ))}
      </ul>
    </PartnerSection>
  );
}
