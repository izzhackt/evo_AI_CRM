"use client";

import { presenceLine, type InboxPeer } from "@/lib/v3/inbox-presence";

import { useConversationPresence, type InboxPresenceIdentity } from "./useConversationPresence";

/**
 * Тихая строка шапки диалога: «Айкуль С. смотрит» / «Айкуль С. печатает…» / «Айкуль С. и ещё 1 смотрят». Полные имена
 * в подсказке. Область `aria-live="polite"` стоит всегда, а слов в ней нет, пока в диалоге никого больше нет.
 * «Печатает» — слово, а не только цвет: это риск, что двое ответят клиенту сразу.
 */
export function InboxPresenceStatus({ peers }: Readonly<{ peers: readonly InboxPeer[] }>) {
  const line = presenceLine(peers);
  return (
    <span
      role="status"
      aria-live="polite"
      className={`min-w-0 truncate empty:hidden ${line?.typing ? "text-warn" : "text-fg-2"}`}
      title={line?.title}
      data-testid="v3-inbox-presence"
      data-presence={line ? (line.typing ? "typing" : "viewing") : "none"}
    >
      {line?.text}
    </span>
  );
}

/** Живое присутствие по Realtime; `previewPeers` — готовый список для статичной проверки вёрстки (сеть не нужна). */
export function InboxPresence({ conversationId, identity, previewPeers }: Readonly<{
  conversationId: string;
  identity: InboxPresenceIdentity | null;
  previewPeers?: readonly InboxPeer[];
}>) {
  const live = useConversationPresence(conversationId, previewPeers ? null : identity);
  return <InboxPresenceStatus peers={previewPeers ?? live} />;
}
