import type { ReactNode } from "react";

import type { InboxAssistantConfig } from "@/components/staff/inbox/InboxAiAssistant";
import { InboxChatLazy } from "@/components/staff/inbox/InboxChatLazy";
import type { readLeadChat } from "@/lib/v3/inbox-source";

import { LeadColumnFrame } from "./LeadColumnFrame";

export type LeadChatData = NonNullable<Awaited<ReturnType<typeof readLeadChat>>>;

/** Переписка лида колонкой: тот же чат, что в «WhatsApp», без рамки; поле ответа прижато к низу. */
export function LeadChatColumn({ data, storageScope, conversationId, person, extras, task, assistant }: Readonly<{
  data: LeadChatData;
  /** «организация:сотрудник» — черновики разных сотрудников не смешиваются. */
  storageScope: string;
  conversationId: string;
  person: string;
  /** Заявки с сайта над перепиской. */
  extras: ReactNode;
  /** Кнопка «Задача» рядом с «Заметка»; null — создавать нельзя. */
  task: ReactNode;
  assistant: InboxAssistantConfig | null;
}>) {
  return (
    <LeadColumnFrame title="Чат" extras={extras}>
      {/* В одну колонку — высота по окну, как раньше; в две — всё, что осталось до низа. */}
      <div className="flex h-[min(75dvh,48rem)] min-h-96 min-w-0 flex-col overflow-hidden @4xl:h-auto @4xl:min-h-72 @4xl:flex-1">
        <InboxChatLazy
          key={conversationId}
          conversationId={conversationId}
          person={person}
          // Заметка, набранная на карточке, пропадает при уходе — спрашиваем (п. 43).
          chat={data.chat.noteComposer ? { ...data.chat, noteComposer: { ...data.chat.noteComposer, guardLeave: true } } : data.chat}
          listPulse={null}
          searchQuery={null}
          sort="newest"
          tab="all"
          storageScope={storageScope}
          mediaAttachmentContext={data.attachmentContext}
          assistant={assistant}
          composerTask={task}
        />
      </div>
    </LeadColumnFrame>
  );
}
