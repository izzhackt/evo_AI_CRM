"use client";

import { Button } from "@/components/ui/button";
import type { B2bMessageChannel, B2bPartner } from "@/lib/v3/b2b";

import { DraftForm, NoteForm, ReplyForm } from "./MessageForms";
import { PartnerForm } from "./PartnerForm";
import { useB2bCommand } from "./useB2bCommand";

/** Что сделать с партнёром. При «Не писать» писать нечего — только записать ответ или заметку. */
export function PartnerActions({ partner, channel }: Readonly<{ partner: B2bPartner; channel: B2bMessageChannel }>) {
  return (
    <div className="flex flex-wrap gap-2">
      {partner.doNotContact ? null : <DraftForm partnerId={partner.id} channel={channel} trigger={<Button variant="outline">Написать</Button>} />}
      <ReplyForm partnerId={partner.id} trigger={<Button variant="outline">Записать ответ</Button>} />
      <NoteForm partnerId={partner.id} trigger={<Button variant="ghost">Заметка</Button>} />
      <PartnerForm partner={partner} trigger={<Button variant="ghost">Изменить</Button>} />
    </div>
  );
}

/** «Не писать» ставит человек или слова партнёра; снимает только человек. */
export function StopControl({ partner }: Readonly<{ partner: B2bPartner }>) {
  const { run, busy, message } = useB2bCommand();
  return (
    <>
      <Button variant={partner.doNotContact ? "outline" : "ghost"} disabled={busy}
        onClick={() => run(partner.doNotContact ? "stop.clear" : "stop.set", { partnerId: partner.id })}>
        {partner.doNotContact ? "Разрешить писать" : "Не писать"}
      </Button>
      {message ? <span role="alert" className="t-caption self-center text-danger">{message}</span> : null}
    </>
  );
}
