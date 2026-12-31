import { StatusChip } from "@/components/staff/blocks/StatusChip";
import { B2B_KIND_LABELS, b2bNextMessageKind, type B2bCard, type B2bMessageChannel, type B2bMessageKind } from "@/lib/v3/b2b";

import { PartnerDetails } from "./PartnerDetails";
import { PartnerDock } from "./PartnerDock";
import { PartnerThread } from "./PartnerThread";
import { StageControl } from "./StageControl";
import { UnclaimedChats } from "./UnclaimedChats";

/** Куда писать по умолчанию: в тот чат, где партнёр написал, иначе почтой. Напоминание бывает только почтой. */
function defaultChannel(card: B2bCard, kind: B2bMessageKind): B2bMessageChannel {
  if (kind === "reminder") return "email";
  const chat = card.chats.find((item) => item.linked && !item.excluded && item.lastInboundMessageId);
  return chat ? chat.channel : "email";
}

/** Открытый партнёр: кто это и на каком этапе, вся переписка и внизу следующий шаг. Остальное — под «О партнёре». */
export function PartnerConversation({ card, readOnly, nowIso }: Readonly<{ card: B2bCard; readOnly: boolean; nowIso: string }>) {
  const { partner } = card;
  const kind = b2bNextMessageKind(card.feed);
  return (
    <article aria-labelledby="b2b-partner" className="flex min-h-0 min-w-0 flex-col overflow-hidden bg-bg @max-2xl:min-h-[28rem]">
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border bg-surface px-5 py-3">
        <div className="min-w-0 flex-1 basis-40">
          <h2 id="b2b-partner" className="t-section break-words text-fg">{partner.name}</h2>
          <p className="t-body-compact text-fg-2">{[B2B_KIND_LABELS[partner.kind], partner.city].filter(Boolean).join(" · ")}</p>
        </div>
        {partner.doNotContact ? (
          <StatusChip label={partner.doNotContactReason === "asked" ? "Просили не писать" : "Не писать"} tone="danger" />
        ) : null}
        <StageControl partner={partner} readOnly={readOnly} />
        <PartnerDetails card={card} readOnly={readOnly} nowIso={nowIso} />
      </header>
      <UnclaimedChats partnerId={partner.id} chats={card.chats} readOnly={readOnly} />
      <PartnerThread items={card.feed} nowIso={nowIso} />
      <PartnerDock partner={partner} contacts={card.contacts} pending={card.pending} chats={card.chats} channel={defaultChannel(card, kind)}
        kind={kind} readOnly={readOnly} />
    </article>
  );
}
