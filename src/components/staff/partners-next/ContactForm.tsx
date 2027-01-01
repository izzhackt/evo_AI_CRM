"use client";

import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { B2B_CHANNEL_LABELS, B2B_CONTACT_CHANNELS } from "@/lib/v3/b2b";

import { Field, filled, FormDialog } from "./FormDialog";

export function ContactForm({ partnerId, trigger, only, onClosed }: Readonly<{
  partnerId: string; trigger: React.ReactNode;
  /** Нужна именно почта (под письмом без адреса): вид не выбирают. */
  only?: "email"; onClosed?: () => void;
}>) {
  return (
    <FormDialog trigger={trigger} title="Новый контакт" submit="Добавить" operation="contact.add" onClosed={onClosed}
      payload={(form) => ({ partnerId, ...filled(form, ["channel", "value", "personName", "roleTitle"]) })}>
      <div className={only ? "grid gap-3" : "grid gap-3 sm:grid-cols-[160px_minmax(0,1fr)]"}>
        {only ? <input type="hidden" name="channel" value={only} /> : (
          <Field id="b2b-contact-channel" label="Вид">
            <NativeSelect id="b2b-contact-channel" name="channel" defaultValue="email">
              {B2B_CONTACT_CHANNELS.map((value) => <option key={value} value={value}>{B2B_CHANNEL_LABELS[value]}</option>)}
            </NativeSelect>
          </Field>
        )}
        <Field id="b2b-contact-value" label={only ? "Адрес почты" : "Адрес, номер или ник"}>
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
