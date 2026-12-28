import type { ReactNode } from "react";

import { salesStageChip } from "@/lib/v3/stages";
import { phoneContactNote, type PhoneContact } from "@/lib/v3/phone";

import { StageChip } from "../blocks/StatusChip";
import { shortPersonName } from "../queue/person-name";

/** Кто на линии: состояние, имя, номер, этап и ответственный — не больше четырёх данных. */
export function PhoneContactBlock({ title, phone, contact, state, action }: Readonly<{
  title: string; phone: string | null; contact: PhoneContact; state: ReactNode; action?: ReactNode;
}>) {
  const chip = contact.stage ? salesStageChip(contact.stage, contact.ownerName) : null;
  const note = phoneContactNote(contact);
  return (
    <>
      <div className="flex min-h-6 items-center justify-between gap-3">
        <p className="min-w-0">{state}</p>
        {action}
      </div>
      <h2 className="mt-1 break-words t-section text-fg">{title}</h2>
      {contact.name && phone ? <p className="t-body-compact tabular-nums text-fg-2">{phone}</p> : null}
      {chip || contact.ownerName ? (
        <p className="mt-2 flex flex-wrap items-center gap-2 t-body-compact text-fg-2">
          {chip ? <StageChip label={chip.label} phase={chip.phase} /> : null}
          {contact.ownerName ? <span title={contact.ownerName}>Ответственный: {shortPersonName(contact.ownerName)}</span> : null}
        </p>
      ) : null}
      {note ? <p className="mt-1 t-body-compact text-fg-2">{note}</p> : null}
    </>
  );
}
