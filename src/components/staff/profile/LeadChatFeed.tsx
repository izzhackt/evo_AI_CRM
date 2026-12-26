import type { ReactNode } from "react";

import { InboxChatLazy } from "@/components/staff/inbox/InboxChatLazy";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import { readLeadChat } from "@/lib/v3/inbox-source";

import { NamedCard } from "./next/NamedCard";

/**
 * «Лента» лида с перепиской (владелец 26.12.2026: «как в amoCRM»): сообщения WhatsApp, звонки, заметки, задачи и
 * события одним потоком, с полем ответа и заметкой. Тот же чат, что в разделе «WhatsApp». Не открылся — прежняя лента.
 */
export async function LeadChatFeed({ actor, conversationId, person, extras, task, fallback }: Readonly<{
  actor: ActivePlatformActor;
  conversationId: string;
  person: string;
  /** Заявки с сайта над перепиской. */
  extras: ReactNode;
  /** Кнопка «Задача» рядом с «Заметка» под перепиской; null — создавать нельзя. */
  task: ReactNode;
  fallback: ReactNode;
}>) {
  const data = await readLeadChat(actor, conversationId).catch(() => null);
  if (!data) return fallback;
  return (
    <NamedCard title="Лента" titleId="lead-feed-title" testId="v3-lead-feed">
      <div className="grid grid-cols-1 gap-3">
        {extras}
        <div className="flex h-[min(75dvh,48rem)] min-h-96 min-w-0 flex-col overflow-hidden rounded-ctl border border-border">
          <InboxChatLazy
            key={conversationId}
            conversationId={conversationId}
            person={person}
            chat={data.chat}
            listPulse={null}
            searchQuery={null}
            sort="newest"
            tab="all"
            storageScope={`${actor.organizationId}:${actor.membershipId}`}
            mediaAttachmentContext={data.attachmentContext}
            composerTask={task}
          />
        </div>
      </div>
    </NamedCard>
  );
}
