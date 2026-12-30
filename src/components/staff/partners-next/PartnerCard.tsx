import { StatusChip } from "@/components/staff/blocks/StatusChip";
import { formatDayRu } from "@/lib/v3/ai-agents-view";
import { B2B_KIND_LABELS, B2B_STAGE_LABELS, b2bSafeUrl, type B2bCard, type B2bMessageChannel } from "@/lib/v3/b2b";

import { PartnerActions, StopControl } from "./PartnerActions";
import { PartnerChats } from "./PartnerChats";
import { PartnerContacts } from "./PartnerContacts";
import { PartnerFeed } from "./PartnerFeed";
import { PartnerLog } from "./PartnerLog";
import { PendingDraft } from "./PendingDraft";

/** Куда писать по умолчанию: в тот чат, где партнёр написал, иначе почтой. */
function defaultChannel(card: B2bCard): B2bMessageChannel {
  const chat = card.chats.find((item) => item.linked && !item.excluded && item.lastInboundMessageId);
  return chat ? chat.channel : "email";
}

export function PartnerCard({ card, readOnly, nowIso }: Readonly<{ card: B2bCard; readOnly: boolean; nowIso: string }>) {
  const { partner } = card;
  const website = b2bSafeUrl(partner.website);
  const source = b2bSafeUrl(partner.sourceUrl);
  const email = card.contacts.find((contact) => contact.channel === "email")?.value ?? null;
  return (
    <article aria-labelledby="b2b-partner" className="grid content-start gap-4 rounded-card border border-border bg-surface p-4">
      <header className="grid gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="b2b-partner" className="t-record-title break-words text-fg">{partner.name}</h2>
          <StatusChip label={B2B_STAGE_LABELS[partner.stage]} />
          {partner.doNotContact ? (
            <StatusChip label={partner.doNotContactReason === "asked" ? "Просили не писать" : "Не писать"} tone="danger" />
          ) : null}
          <span className="ml-auto flex gap-1">
            {readOnly ? null : <StopControl partner={partner} />}
            <PartnerLog log={card.log} nowIso={nowIso} />
          </span>
        </div>
        <p className="t-body-compact flex flex-wrap gap-x-3 text-fg-3">
          <span>{[B2B_KIND_LABELS[partner.kind], partner.city].filter(Boolean).join(" · ")}</span>
          {website ? <a className="break-all text-accent-text underline underline-offset-4" href={website} target="_blank" rel="noreferrer">сайт</a> : null}
          {source ? <a className="text-accent-text underline underline-offset-4" href={source} target="_blank" rel="noreferrer">где нашли</a> : null}
          {partner.nextReminderOn ? <span>напомнить {formatDayRu(partner.nextReminderOn)}</span> : null}
        </p>
        {partner.summary ? <p className="t-body-compact whitespace-pre-wrap break-words text-fg">{partner.summary}</p> : null}
      </header>
      {card.pending ? (
        <PendingDraft key={card.pending.id} partnerId={partner.id} pending={card.pending} chats={card.chats} email={email} readOnly={readOnly} />
      ) : null}
      {readOnly ? null : <PartnerActions partner={partner} channel={defaultChannel(card)} />}
      <PartnerChats partnerId={partner.id} chats={card.chats} readOnly={readOnly} />
      <PartnerFeed items={card.feed} nowIso={nowIso} />
      <PartnerContacts partnerId={partner.id} contacts={card.contacts} readOnly={readOnly} />
    </article>
  );
}
