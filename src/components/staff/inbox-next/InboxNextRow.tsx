import Link from "next/link";

import { ContactPhone, type InboxConversation } from "@/components/staff/Inbox";
import { inboxPreviewLine } from "@/lib/v3/whatsapp-chat";
import { cn } from "@/lib/utils";

/**
 * Строка диалога как в мессенджере (решение владельца 11.12.2026): имя и время, ниже начало последнего сообщения
 * («Вы: » у нашего) и справа «Ждёт 20 мин» простым текстом. Без имени вместо «WhatsApp» стоит номер; в строке номера
 * больше нет, он в шапке чата. Вся строка — ссылка на диалог (`aria-current` у открытого).
 */
export function InboxNextRow({ conversation, active, channelHealthy = true }: Readonly<{
  conversation: InboxConversation;
  active: boolean;
  /** Канал исправен. Если нет, «Ждёт» не рисуется: беда канала уже названа один раз над списком, а срок без связи сбивает с толку. */
  channelHealthy?: boolean;
}>) {
  const unnamedPhone = conversation.person === "WhatsApp" ? conversation.phone : null;
  const preview = inboxPreviewLine(conversation.lastMessage);
  const waiting = conversation.waitingSince && channelHealthy
    ? `Ждёт${conversation.awaitingReplyFor ? ` ${conversation.awaitingReplyFor}` : ` с ${conversation.waitingSince}`}`
    : null;
  return (
    <li className="border-b border-border" data-testid="v3-inbox-row" data-conversation-id={conversation.id}>
      <Link
        href={conversation.href}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex min-h-16 w-full flex-col justify-center gap-0.5 px-4 py-2.5 text-start focus-visible:-outline-offset-2",
          active ? "bg-accent-weak" : "hover:bg-surface-2",
        )}
      >
        <span className="flex w-full items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate t-item text-fg">
            {unnamedPhone ? <ContactPhone phone={unnamedPhone} className="tabular-nums" /> : conversation.person}
          </span>
          <span className="t-meta shrink-0 tabular-nums text-fg-3">{conversation.listTime}</span>
        </span>
        {preview || waiting ? (
          <span className="flex w-full items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate t-meta text-fg-2" data-testid="v3-inbox-row-preview">{preview}</span>
            {waiting ? (
              <span className="t-meta shrink-0 font-semibold text-warn" title={`Ждёт ответа с ${conversation.waitingSince}`}>{waiting}</span>
            ) : null}
          </span>
        ) : null}
      </Link>
    </li>
  );
}
