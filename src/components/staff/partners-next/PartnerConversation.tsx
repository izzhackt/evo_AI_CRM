import { StatusChip } from "@/components/staff/blocks/StatusChip";
import { B2B_KIND_LABELS, b2bNextMessageKind, b2bSafeUrl, type B2bCard, type B2bMessageChannel, type B2bMessageKind } from "@/lib/v3/b2b";

import { KindTile } from "./PartnerIcons";
import { PartnerDock } from "./PartnerDock";
import { PartnerThread } from "./PartnerThread";

/** Куда писать по умолчанию: в тот чат, где партнёр написал, иначе почтой. Напоминание бывает только почтой. */
function defaultChannel(card: B2bCard, kind: B2bMessageKind): B2bMessageChannel {
  if (kind === "reminder") return "email";
  const chat = card.chats.find((item) => item.linked && !item.excluded && item.lastInboundMessageId);
  return chat ? chat.channel : "email";
}

function siteName(url: string): string {
  return new URL(url).hostname.replace(/^www\./, "");
}

/** Центр экрана: кто это, вся переписка по всем каналам и внизу то, что уйдёт следующим. */
export function PartnerConversation({ card, readOnly, nowIso }: Readonly<{ card: B2bCard; readOnly: boolean; nowIso: string }>) {
  const { partner } = card;
  const kind = b2bNextMessageKind(card.feed);
  const website = b2bSafeUrl(partner.website);
  return (
    <article aria-labelledby="b2b-partner" className="flex min-h-0 min-w-0 flex-col overflow-hidden bg-bg @max-3xl:min-h-[28rem]">
      <header className="flex items-center gap-3 border-b border-border bg-surface px-5 py-3">
        <KindTile kind={partner.kind} className="size-11" />
        <div className="min-w-0 flex-1">
          <h2 id="b2b-partner" className="t-section break-words text-fg">{partner.name}</h2>
          <p className="t-body-compact flex flex-wrap gap-x-2 text-fg-2">
            <span>{[B2B_KIND_LABELS[partner.kind], partner.city].filter(Boolean).join(" · ")}</span>
            {website ? (
              <a className="text-accent-text underline underline-offset-4" href={website} target="_blank" rel="noreferrer">{siteName(website)}</a>
            ) : null}
          </p>
        </div>
        {partner.doNotContact ? (
          <StatusChip label={partner.doNotContactReason === "asked" ? "Просили не писать" : "Не писать"} tone="danger" />
        ) : null}
      </header>
      <PartnerThread items={card.feed} nowIso={nowIso} />
      <PartnerDock partner={partner} contacts={card.contacts} pending={card.pending} chats={card.chats} channel={defaultChannel(card, kind)}
        kind={kind} readOnly={readOnly} />
    </article>
  );
}
