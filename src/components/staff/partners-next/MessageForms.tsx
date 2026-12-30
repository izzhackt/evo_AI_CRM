"use client";

import { useState } from "react";

import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import {
  B2B_CHANNEL_LABELS, B2B_CONTACT_CHANNELS, B2B_KIND_OF_MESSAGE_LABELS, B2B_MESSAGE_CHANNELS, B2B_MESSAGE_KINDS,
  type B2bMessageChannel,
} from "@/lib/v3/b2b";

import { Field, filled, FormDialog } from "./FormDialog";

/** Черновик письма или сообщения: после сохранения его ещё нужно одобрить. */
export function DraftForm({ partnerId, trigger, channel: initial }: Readonly<{
  partnerId: string; trigger: React.ReactNode; channel: B2bMessageChannel;
}>) {
  const [channel, setChannel] = useState<B2bMessageChannel>(initial);
  return (
    <FormDialog trigger={trigger} title="Написать" submit="Сохранить черновик" operation="draft.save"
      payload={(form) => ({ partnerId, ...filled(form, ["channel", "kind", "subject", "body"]) })}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="b2b-draft-channel" label="Куда">
          <NativeSelect id="b2b-draft-channel" name="channel" value={channel}
            onChange={(event) => setChannel(event.target.value as B2bMessageChannel)}>
            {B2B_MESSAGE_CHANNELS.map((value) => <option key={value} value={value}>{B2B_CHANNEL_LABELS[value]}</option>)}
          </NativeSelect>
        </Field>
        <Field id="b2b-draft-kind" label="Что это">
          <NativeSelect id="b2b-draft-kind" name="kind" defaultValue="offer">
            {B2B_MESSAGE_KINDS.map((value) => <option key={value} value={value}>{B2B_KIND_OF_MESSAGE_LABELS[value]}</option>)}
          </NativeSelect>
        </Field>
      </div>
      {channel === "email" ? <Field id="b2b-draft-subject" label="Тема"><Input id="b2b-draft-subject" name="subject" maxLength={200} /></Field> : null}
      <Field id="b2b-draft-body" label="Текст"><Textarea id="b2b-draft-body" name="body" required rows={8} maxLength={8000} /></Field>
    </FormDialog>
  );
}

/** Ответ, пришедший мимо CRM (почта, звонок): записать в ленту. «Не пишите» в нём ставит стоп. */
export function ReplyForm({ partnerId, trigger }: Readonly<{ partnerId: string; trigger: React.ReactNode }>) {
  return (
    <FormDialog trigger={trigger} title="Записать ответ партнёра" submit="Записать" operation="reply.log"
      payload={(form) => ({ partnerId, ...filled(form, ["channel", "body"]) })}>
      <Field id="b2b-reply-channel" label="Откуда">
        <NativeSelect id="b2b-reply-channel" name="channel" defaultValue="email">
          {B2B_CONTACT_CHANNELS.map((value) => <option key={value} value={value}>{B2B_CHANNEL_LABELS[value]}</option>)}
        </NativeSelect>
      </Field>
      <Field id="b2b-reply-body" label="Что ответили"><Textarea id="b2b-reply-body" name="body" required rows={6} maxLength={8000} /></Field>
    </FormDialog>
  );
}

export function NoteForm({ partnerId, trigger }: Readonly<{ partnerId: string; trigger: React.ReactNode }>) {
  return (
    <FormDialog trigger={trigger} title="Заметка" submit="Сохранить" operation="note.add"
      payload={(form) => ({ partnerId, ...filled(form, ["body"]) })}>
      <Field id="b2b-note-body" label="Текст заметки"><Textarea id="b2b-note-body" name="body" required rows={4} maxLength={8000} /></Field>
    </FormDialog>
  );
}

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
