"use client";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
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
      <PartnerFacts partner={card.partner} readOnly={readOnly} />
      <PartnerContacts partnerId={card.partner.id} contacts={card.contacts} readOnly={readOnly} />
      <PartnerChats chats={card.chats} />
      <PartnerLog log={card.log} nowIso={nowIso} />
    </>
  );
}

/** Карточка организации — в выезжающей панели: для письма она не нужна, а нужна, когда ищут номер или что-то правят. */
export function PartnerDetails(props: Props) {
  return (
    <Sheet>
      <SheetTrigger asChild><Button variant="ghost">О партнёре</Button></SheetTrigger>
      <SheetContent aria-describedby={undefined}>
        <SheetHeader><SheetTitle>{props.card.partner.name}</SheetTitle></SheetHeader>
        <div role="region" aria-label="Карточка партнёра" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto focus-visible:-outline-offset-2!">
          <PartnerDetailsBody {...props} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
