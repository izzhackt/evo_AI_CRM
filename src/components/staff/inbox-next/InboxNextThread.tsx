import Link from "next/link";
import { ArrowLeftIcon, FolderOpenIcon, UserRoundIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { StageChip } from "@/components/staff/blocks/StatusChip";
import { ChatHeaderLink } from "@/components/staff/chats-next/ChatHeaderLink";
import { ContactPhone, channelWarning, spokenPhone, type InboxView } from "@/components/staff/Inbox";
import type { InboxAssistantConfig } from "@/components/staff/inbox/InboxAiAssistant";
import { InboxChat } from "@/components/staff/inbox/InboxChat";
import { InboxPresence } from "@/components/staff/inbox/InboxPresence";
import type { InboxPresenceIdentity } from "@/components/staff/inbox/useConversationPresence";
import { InboxWaitBadge } from "@/components/staff/inbox-next/InboxWaitBadge";
import { DialButton } from "@/components/staff/telephony/DialButton";
import type { InboxPeer } from "@/lib/v3/inbox-presence";
import { ContactAvatar } from "./ContactAvatar";
import { OpenLeadButton } from "./OpenLeadButton";
import { LeadPaneOpenLink, LeadPaneToggle } from "./lead-pane/LeadPaneFrame";
import { leadPaneModel } from "./lead-pane/lead-pane-model";
import type { InboxLeadPaneData } from "@/lib/v3/inbox-lead-pane";
import type { V3InboxMediaAttachmentContext } from "@/lib/v3/inbox-media";
import type { DialOptions } from "@/lib/v3/telephony-dial";

export type InboxNextThreadProps = Readonly<{
  view: InboxView;
  profileHref: string | null;
  profileLabel: string;
  /** У чата нет ни лида, ни дела, а сотрудник может завести лида: имя и «Карточка лида» его открывают (26.12.2026). */
  canOpenLead?: boolean;
  /** Лид есть, но карточка не открыта: вместо кнопок — почему («Лид у другого менеджера»), №17, №22. */
  leadNote?: string | null;
  storageScope: string;
  mediaAttachmentContext: V3InboxMediaAttachmentContext | null;
  assistant: InboxAssistantConfig | null;
  dial: DialOptions | null;
  /** Кто смотрит этот диалог сейчас (Realtime); `null` — присутствие выключено. */
  presence?: InboxPresenceIdentity | null;
  /** Готовый список вместо сети: только для статичной проверки вёрстки. */
  presencePreview?: readonly InboxPeer[];
  /** Данные панели лида (решение владельца 11.12.2026); null — у чата нет лида или чтения не вышло. */
  leadPane?: InboxLeadPaneData | null;
}>;

/**
 * Открытый диалог: тонкая шапка (имя, этап доски, «Ждёт ответа», «Ночью отвечает автоответчик», номер, беда канала на
 * виду, «Позвонить», «Карточка лида» / «Открыть дело» — значками: всё место отдано имени) и прежний движок чата `InboxChat` без изменений: лента, опрос,
 * черновики, ворота отправки и строка «Только чтение» (Wazzup, `receive_only`) — его. Своего поля ответа и вызова
 * отправки у шапки нет.
 */
export function InboxNextThread({ view, profileHref, profileLabel, canOpenLead = false, leadNote = null, storageScope, mediaAttachmentContext, assistant, dial, presence = null, presencePreview, leadPane }: InboxNextThreadProps) {
  const open = view.selected;
  if (!open) return null;
  // Над полем ответа та же беда уже сказана своей строкой («требует проверки», «не подключён»): в шапке второй раз её нет.
  const sayInComposer = open.chat.replyAccess === "attention" || open.chat.replyAccess === "not_connected";
  const warning = sayInComposer ? null : channelWarning(open.channelState);
  const spokenTitle = `${open.person}${open.phone ? `, ${spokenPhone(open.phone)}` : ""}`;
  // Значок по месту назначения (подпись «Открыть дело» / «Карточка лида» страница выбирает по тому же адресу): дело — папка, как в «Переписке».
  const profileIcon = profileHref?.startsWith("/profile?case=") ? FolderOpenIcon : UserRoundIcon;
  const pane = leadPaneModel(view, profileHref, leadPane);
  return (
    <section
      aria-label={`Переписка: ${spokenTitle}`}
      className="v3-inbox-thread flex min-h-0 min-w-0 flex-col"
      data-testid="v3-inbox-thread"
      data-conversation-id={open.id}
    >
      <header className="flex shrink-0 items-center gap-1 border-b border-border px-3 py-2 @2xl:px-4">
        <Button variant="ghost" size="icon" asChild className="-ms-1 text-fg-2 @4xl:hidden">
          <Link href={view.queueCurrentHref} aria-label="Назад к списку диалогов"><ArrowLeftIcon aria-hidden="true" /></Link>
        </Button>
        <ContactAvatar src={open.avatarUrl} channel={open.channel} className="me-2 @max-2xl:me-1 @max-2xl:size-8" />
        <div className="min-w-0 flex-1 self-center">
          <div className="flex min-w-0 items-center gap-x-2">
            <h2 className="t-item min-w-0 truncate font-semibold text-fg" title={open.person}>
              {profileHref ? <Link href={profileHref} className="underline underline-offset-4" data-testid="v3-inbox-lead-name">{open.person}</Link>
                : canOpenLead ? <OpenLeadButton key={open.id} conversationId={open.id} name={open.person} />
                : open.person}
            </h2>
          </div>
          {/* Узкий экран: вторая строка одна. Пока в диалоге есть кто-то ещё, строку делят «Ждёт» и «Айкуль С. смотрит»: этап в шапке на это время скрыт (он есть в списке и в карточке).
              Присутствие берёт остаток строки, но не уже «Имя Ф. печатает…» (basis-40), иначе переносится: обрезается только хвост, имена целиком в подсказке. */}
          <div className="group/line mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 t-meta text-fg-2 *:data-presence:grow *:data-presence:basis-40 @max-2xl:has-[[data-presence=viewing],[data-presence=typing]]:flex-nowrap">
            {open.chat.stage ? (
              <span className="@max-2xl:group-has-[[data-presence=viewing],[data-presence=typing]]/line:hidden"><StageChip label={open.chat.stage.label} phase={open.chat.stage.phase} /></span>
            ) : null}
            {open.phone ? <ContactPhone phone={open.phone} className="block tabular-nums text-fg-2 @max-2xl:hidden" /> : null}
            {leadNote ? <span data-testid="v3-inbox-lead-note">{leadNote}</span> : null}
            {open.chat.autoreplyAtNight ? (
              <span className="@max-2xl:sr-only" data-testid="v3-inbox-autoreply-chip">Ночью отвечает автоответчик</span>
            ) : null}
            {open.waitingSince ? (
              <InboxWaitBadge
                since={open.waitingSinceIso ?? ""}
                title={`Ждёт ответа с ${open.waitingSince}`}
                lead={<><span className="@max-2xl:hidden">Ждёт ответа</span><span className="@2xl:hidden">Ждёт</span></>}
              />
            ) : null}
            <InboxPresence conversationId={open.id} identity={presence} previewPeers={presencePreview} />
          </div>
          {pane ? <LeadPaneOpenLink /> : null}
          {warning ? <p className="mt-0.5 t-meta text-warn" role="status" data-testid="v3-inbox-thread-channel">{warning}</p> : null}
        </div>
        {/* В Instagram номера нет: кнопка набирала бы пустоту. С добавленным номером звонят из карточки лида. */}
        {dial?.status === "ready" && open.canonicalContext.leadId && open.channel !== "instagram" ? (
          <DialButton leadId={open.canonicalContext.leadId} mapped={dial.mapped} subject={open.person} ghost iconOnly />
        ) : null}
        {pane ? <LeadPaneToggle model={pane} /> : null}
        {profileHref ? <ChatHeaderLink href={profileHref} label={profileLabel} icon={profileIcon} testId="v3-inbox-profile-link" ghost /> : canOpenLead ? <OpenLeadButton key={open.id} conversationId={open.id} /> : null}
      </header>
      <InboxChat
        key={open.id}
        conversationId={open.id}
        person={spokenTitle}
        chat={open.chat}
        listPulse={view.listPulse}
        searchQuery={view.searchQuery}
        sort={view.sort}
        tab={view.tab}
        storageScope={storageScope}
        mediaAttachmentContext={mediaAttachmentContext}
        assistant={assistant}
      />
    </section>
  );
}
