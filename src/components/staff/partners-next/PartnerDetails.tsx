"use client";

import type { B2bCard } from "@/lib/v3/b2b";

import { PartnerChats } from "./PartnerChats";
import { PartnerContacts } from "./PartnerContacts";
import { PartnerFacts } from "./PartnerFacts";
import { PartnerLog } from "./PartnerLog";

type Props = Readonly<{ card: B2bCard; readOnly: boolean; nowIso: string }>;

/** Содержимое карточки: что известно, контакты, чаты и журнал. */
export function PartnerDetailsBody({ card, readOnly, nowIso }: Props) {
  return (
    <>
      <PartnerFacts partner={card.partner} readOnly={readOnly} nowIso={nowIso} />
      <PartnerContacts partnerId={card.partner.id} contacts={card.contacts} readOnly={readOnly} />
      <PartnerChats chats={card.chats} />
      <PartnerLog log={card.log} nowIso={nowIso} />
    </>
  );
}

/**
 * Карточка организации на месте переписки: для письма она не нужна, а нужна, когда ищут номер или что-то правят.
 * Не боковой панелью: справа ничего не выезжает (владелец, 01.01).
 */
export function PartnerDetails(props: Props) {
  return (
    <div role="region" aria-label="Карточка партнёра" tabIndex={0} className="relative min-h-0 flex-1 overflow-y-auto bg-surface focus-visible:-outline-offset-2!">
      <div className="mx-auto max-w-[44rem]">
        <PartnerDetailsBody {...props} />
      </div>
    </div>
  );
}
