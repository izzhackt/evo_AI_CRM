import type { ReactNode } from "react";

import type { ActivePlatformActor } from "@/lib/platform-auth";
import { readInboxAssistantConfig } from "@/lib/server/inbox-assistant";
import { readLeadChat } from "@/lib/v3/inbox-source";

import { LeadChatColumn } from "./LeadChatColumn";

/**
 * Переписка лида (владелец 26.12.2026: «как в amoCRM»; 27.12: колонкой до низа окна): сообщения WhatsApp, звонки,
 * заметки, задачи и события одним потоком, с полем ответа. Не открылась — `fallback`, колонка заметок и событий.
 */
export async function LeadChatFeed({ actor, conversationId, person, extras, task, fallback }: Readonly<{
  actor: ActivePlatformActor;
  conversationId: string;
  person: string;
  extras: ReactNode;
  task: ReactNode;
  fallback: ReactNode;
}>) {
  const [data, assistant] = await Promise.all([readLeadChat(actor, conversationId).catch(() => null), readInboxAssistantConfig(actor)]);
  if (!data) return fallback;
  return (
    <LeadChatColumn
      data={data}
      storageScope={`${actor.organizationId}:${actor.membershipId}`}
      conversationId={conversationId}
      person={person}
      extras={extras}
      task={task}
      assistant={assistant}
    />
  );
}
