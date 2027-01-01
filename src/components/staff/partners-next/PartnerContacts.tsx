"use client";

import { EllipsisIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { b2bMailtoAddress, b2bSafeUrl, type B2bContact } from "@/lib/v3/b2b";

import { ContactForm } from "./ContactForm";
import { ChannelMark } from "./PartnerIcons";
import { PartnerSection } from "./PartnerSection";
import { RemoveContact } from "./RemoveContact";

function contactHref(contact: B2bContact): string | null {
  if (contact.channel === "email") return b2bMailtoAddress(contact.value);
  if (contact.channel === "phone" || contact.channel === "whatsapp") return `tel:${contact.value.replace(/[^+\d]/g, "")}`;
  return `https://www.instagram.com/${contact.value.replace(/^@/, "").replace(/^.*instagram\.com\//i, "").split(/[/?]/)[0]}/`;
}

/** Контакты организации: знак канала, адрес, кто это и где найдено. */
export function PartnerContacts({ partnerId, contacts, readOnly }: Readonly<{
  partnerId: string; contacts: readonly B2bContact[]; readOnly: boolean;
}>) {
  // Убирают контакт редко: крестики появляются, только когда об этом попросили под «⋯».
  const [removing, setRemoving] = useState(false);
  // Убрали последний — режим кончился: следующий добавленный контакт не должен появиться с крестиком.
  if (removing && contacts.length === 0) setRemoving(false);
  const crosses = removing && !readOnly && contacts.length > 0;
  return (
    <PartnerSection id="b2b-contacts" title="Контакты" action={readOnly ? null : (
      <div className="flex">
        {crosses ? (
          <Button variant="ghost" onClick={() => { setRemoving(false); document.getElementById("b2b-contacts")?.focus(); }}>Готово</Button>
        ) : null}
        <ContactForm partnerId={partnerId} trigger={<Button variant="ghost" size="icon" aria-label="Добавить контакт"><PlusIcon aria-hidden="true" /></Button>} />
        {contacts.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Действия с контактами"><EllipsisIcon aria-hidden="true" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem onSelect={() => setRemoving(true)}>Убрать контакт</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    )}>
      {contacts.length === 0 ? <p className="t-body-compact text-fg-3">Контактов нет.</p> : (
        <ul className="-my-2 grid gap-1">
          {contacts.map((contact) => {
            const source = b2bSafeUrl(contact.sourceUrl);
            const person = [contact.personName, contact.roleTitle].filter(Boolean).join(", ");
            return (
              <li key={contact.id} className="flex min-h-11 items-start gap-2.5 text-fg-2">
                <span className="mt-3.5"><ChannelMark channel={contact.channel} /></span>
                <div className="t-body-compact min-w-0 flex-1 py-3">
                  <a className="[overflow-wrap:anywhere] text-accent-text underline underline-offset-4" href={contactHref(contact) ?? undefined}>{contact.value}</a>
                  {person ? <p className="break-words text-fg-2">{person}</p> : null}
                  {contact.closed ? <p className="text-fg-3">лид не в «Сотрудничестве»</p> : null}
                  {source ? <a className="t-meta text-fg-2 underline underline-offset-4" href={source} target="_blank" rel="noreferrer">источник</a> : null}
                </div>
                {crosses ? <RemoveContact partnerId={partnerId} contactId={contact.id} value={contact.value} /> : null}
              </li>
            );
          })}
        </ul>
      )}
    </PartnerSection>
  );
}
