"use client";

import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { B2B_CHANNEL_LABELS, B2B_CONTACT_CHANNELS } from "@/lib/v3/b2b";

import { Field, filled, FormDialog } from "./FormDialog";

export function ContactForm({ partnerId, trigger }: Readonly<{ partnerId: string; trigger: React.ReactNode }>) {
  return (
    <FormDialog trigger={trigger} title="Новый контакт" submit="Добавить" operation="contact.add"
      payload={(form) => ({ partnerId, ...filled(form, ["channel", "value", "personName", "roleTitle"]) })}>
      <div className="grid gap-3 sm:grid-cols-[160px_minmax(0,1fr)]">
        <Field id="b2b-contact-channel" label="Вид">
          <NativeSelect id="b2b-contact-channel" name="channel" defaultValue="email">
            {B2B_CONTACT_CHANNELS.map((value) => <option key={value} value={value}>{B2B_CHANNEL_LABELS[value]}</option>)}
          </NativeSelect>
        </Field>
        <Field id="b2b-contact-value" label="Адрес, номер или ник">
          <Input id="b2b-contact-value" name="value" required maxLength={200} />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="b2b-contact-person" label="Имя"><Input id="b2b-contact-person" name="personName" maxLength={120} /></Field>
        <Field id="b2b-contact-role" label="Должность"><Input id="b2b-contact-role" name="roleTitle" maxLength={120} /></Field>
      </div>
    </FormDialog>
  );
}
