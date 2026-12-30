import { Button } from "@/components/ui/button";
import { B2B_CHANNEL_LABELS, b2bMailtoAddress, b2bSafeUrl, type B2bContact } from "@/lib/v3/b2b";

import { ContactForm } from "./MessageForms";
import { RemoveContact } from "./RemoveContact";

function contactHref(contact: B2bContact): string | null {
  if (contact.channel === "email") return b2bMailtoAddress(contact.value);
  if (contact.channel === "phone" || contact.channel === "whatsapp") return `tel:${contact.value.replace(/[^+\d]/g, "")}`;
  return `https://www.instagram.com/${contact.value.replace(/^@/, "").replace(/^.*instagram\.com\//i, "").split(/[/?]/)[0]}/`;
}

/** Контакты организации: канал, значение, кто это и где найдено. */
export function PartnerContacts({ partnerId, contacts, readOnly }: Readonly<{
  partnerId: string; contacts: readonly B2bContact[]; readOnly: boolean;
}>) {
  return (
    <section aria-labelledby="b2b-contacts" className="grid gap-1">
      <div className="flex items-center justify-between gap-2">
        <h3 id="b2b-contacts" className="t-caption text-fg-3">Контакты</h3>
        {readOnly ? null : <ContactForm partnerId={partnerId} trigger={<Button variant="ghost">Добавить контакт</Button>} />}
      </div>
      {contacts.length === 0 ? <p className="t-body-compact text-fg-3">Контактов нет.</p> : (
        <ul className="grid gap-1">
          {contacts.map((contact) => {
            const source = b2bSafeUrl(contact.sourceUrl);
            const person = [contact.personName, contact.roleTitle].filter(Boolean).join(", ");
            return (
              <li key={contact.id} className="t-body-compact flex flex-wrap items-baseline gap-x-2 text-fg">
                <span className="text-fg-3">{B2B_CHANNEL_LABELS[contact.channel]}</span>
                <a className="break-all text-accent-text underline underline-offset-4" href={contactHref(contact) ?? undefined}>{contact.value}</a>
                {person ? <span>{person}</span> : null}
                {source ? <a className="text-fg-3 underline underline-offset-4" href={source} target="_blank" rel="noreferrer">источник</a> : null}
                {readOnly ? null : <RemoveContact partnerId={partnerId} contactId={contact.id} value={contact.value} />}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
