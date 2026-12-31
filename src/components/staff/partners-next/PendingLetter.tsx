"use client";

import { CircleAlertIcon } from "lucide-react";

import { NativeSelect } from "@/components/ui/native-select";
import { B2B_CHANNEL_LABELS, B2B_ERROR_LABELS, B2B_KIND_OF_MESSAGE_LABELS, B2B_REFUSAL_LABELS, type B2bChat, type B2bContact, type B2bPending } from "@/lib/v3/b2b";

import type { DockMore } from "./DockMenu";
import { PendingActions } from "./PendingActions";
import { useChatSend } from "./useChatSend";

/**
 * Письмо, которое ждёт человека, — так, как его увидит партнёр: кому, тема, текст. Почта: одобрить → открыть в своей
 * почте → отметить отправленным. WhatsApp и Instagram: «Одобрить и отправить» в чат, номер которого виден до нажатия.
 */
export function PendingLetter({ partnerId, pending, chats, contacts, readOnly, onEdit, onDone, more }: Readonly<{
  partnerId: string; pending: B2bPending; chats: readonly B2bChat[]; contacts: readonly B2bContact[]; readOnly: boolean; onEdit: () => void;
  /** Шаг сделан, кнопка исчезнет: фокус забирает хозяин. */
  onDone: () => void; more: DockMore;
}>) {
  const chat = useChatSend(partnerId, pending, chats, onDone);
  const email = contacts.find((contact) => contact.channel === "email") ?? null;
  const toEmail = email ? [email.value, email.personName].filter(Boolean).join(" · ") : "нет адреса";
  return (
    <section aria-labelledby="b2b-pending" className="grid gap-3">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h3 id="b2b-pending" className="t-section text-fg">{B2B_KIND_OF_MESSAGE_LABELS[pending.kind]}</h3>
        <span className="t-meta text-fg-2">{pending.status === "draft" ? (pending.author === "agent" ? "черновик агента" : "черновик") : "одобрено, осталось отправить"}</span>
      </div>
      <dl className="t-body-compact grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1">
        <dt className="text-fg-3">Кому</dt>
        <dd className="min-w-0 break-words text-fg">
          {pending.channel === "email" ? toEmail : chat.targets.length > 1 && !readOnly ? (
            <NativeSelect aria-label="Уйдёт в чат" value={chat.target?.conversationId} onChange={(event) => chat.pick(event.target.value)}>
              {chat.targets.map((item) => <option key={item.conversationId} value={item.conversationId}>{item.label}</option>)}
            </NativeSelect>
          ) : chat.target ? `чат ${B2B_CHANNEL_LABELS[chat.target.channel]} ${chat.target.label ?? ""}` : "нет чата, куда ответить"}
        </dd>
        {pending.subject ? <><dt className="text-fg-3">Тема</dt><dd className="t-item min-w-0 break-words text-fg">{pending.subject}</dd></> : null}
      </dl>
      <div role="region" aria-label="Текст письма" tabIndex={0} className="max-h-52 overflow-y-auto focus-visible:-outline-offset-2!">
        <p className="t-body max-w-[68ch] whitespace-pre-wrap break-words text-fg">{pending.body}</p>
      </div>
      {pending.refusal ? (
        <p className="t-body-compact flex gap-2 text-danger">
          <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {B2B_REFUSAL_LABELS[pending.refusal] ?? B2B_ERROR_LABELS.unavailable}
        </p>
      ) : null}
      {readOnly ? null : <PendingActions pending={pending} email={email?.value ?? null} chat={chat} onEdit={onEdit} onDone={onDone} more={more} />}
    </section>
  );
}
