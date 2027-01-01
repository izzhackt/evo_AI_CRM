"use client";

import { useState } from "react";

import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import {
  B2B_CHANNEL_LABELS, B2B_CONTACT_CHANNELS, B2B_KIND_OF_MESSAGE_LABELS, B2B_MESSAGE_CHANNELS, B2B_MESSAGE_KINDS,
  type B2bMessageChannel, type B2bMessageKind, type B2bPending,
} from "@/lib/v3/b2b";

import { Field, filled } from "./FormDialog";
import { InlineForm } from "./InlineForm";

type FormProps = Readonly<{ partnerId: string; onClose: () => void }>;

/** Черновик: новый или правка того, что ждёт одобрения. После сохранения его ещё нужно одобрить. */
export function WriteForm({ partnerId, onClose, channel: initial, kind, draft, blocked }: FormProps & Readonly<{
  channel: B2bMessageChannel; kind: B2bMessageKind; draft: B2bPending | null; blocked: string | null;
}>) {
  const [channel, setChannel] = useState<B2bMessageChannel>(draft?.channel ?? initial);
  return (
    <InlineForm title={draft ? "Изменить черновик" : "Новое письмо"} submit="Сохранить черновик" operation="draft.save" onClose={onClose} blocked={blocked}
      payload={(form) => ({ partnerId, ...filled(form, ["channel", "kind", "subject", "body"]) })}>
      <div className="grid gap-3 @3xl:grid-cols-2">
        <Field id="b2b-draft-channel" label="Куда">
          <NativeSelect id="b2b-draft-channel" name="channel" value={channel}
            onChange={(event) => setChannel(event.target.value as B2bMessageChannel)}>
            {B2B_MESSAGE_CHANNELS.map((value) => <option key={value} value={value}>{B2B_CHANNEL_LABELS[value]}</option>)}
          </NativeSelect>
        </Field>
        <Field id="b2b-draft-kind" label="Что это">
          <NativeSelect id="b2b-draft-kind" name="kind" defaultValue={draft?.kind ?? kind}>
            {B2B_MESSAGE_KINDS.map((value) => <option key={value} value={value}>{B2B_KIND_OF_MESSAGE_LABELS[value]}</option>)}
          </NativeSelect>
        </Field>
      </div>
      {channel === "email" ? (
        <Field id="b2b-draft-subject" label="Тема">
          <Input id="b2b-draft-subject" name="subject" maxLength={200} defaultValue={draft?.subject ?? ""} />
        </Field>
      ) : null}
      <Field id="b2b-draft-body" label="Текст">
        <Textarea id="b2b-draft-body" name="body" required rows={8} maxLength={8000} defaultValue={draft?.body} autoFocus />
      </Field>
    </InlineForm>
  );
}

/** Ответ, пришедший мимо CRM (почта, звонок): записать в ленту. «Не пишите» в нём ставит стоп. */
export function ReplyForm({ partnerId, onClose }: FormProps) {
  return (
    <InlineForm title="Записать ответ партнёра" submit="Записать" operation="reply.log" onClose={onClose}
      payload={(form) => ({ partnerId, ...filled(form, ["channel", "body"]) })}>
      <Field id="b2b-reply-channel" label="Откуда">
        <NativeSelect id="b2b-reply-channel" name="channel" defaultValue="email">
          {B2B_CONTACT_CHANNELS.map((value) => <option key={value} value={value}>{B2B_CHANNEL_LABELS[value]}</option>)}
        </NativeSelect>
      </Field>
      <Field id="b2b-reply-body" label="Что ответили"><Textarea id="b2b-reply-body" name="body" required rows={5} maxLength={8000} autoFocus /></Field>
    </InlineForm>
  );
}

export function NoteForm({ partnerId, onClose }: FormProps) {
  return (
    <InlineForm title="Заметка" submit="Сохранить" operation="note.add" onClose={onClose}
      payload={(form) => ({ partnerId, ...filled(form, ["body"]) })}>
      <Field id="b2b-note-body" label="Видно только сотрудникам"><Textarea id="b2b-note-body" name="body" required rows={3} maxLength={8000} autoFocus /></Field>
    </InlineForm>
  );
}
