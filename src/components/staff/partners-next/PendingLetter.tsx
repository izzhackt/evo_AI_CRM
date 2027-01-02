"use client";

import { CircleAlertIcon } from "lucide-react";
import { useState } from "react";

import { NativeSelect } from "@/components/ui/native-select";
import {
  B2B_CHANNEL_LABELS, B2B_ERROR_LABELS, B2B_KIND_OF_MESSAGE_LABELS, B2B_REFUSAL_LABELS, b2bRepeatsSubject,
  type B2bChat, type B2bContact, type B2bPending,
} from "@/lib/v3/b2b";
import type { B2bGmailSend } from "@/lib/v3/b2b-gmail";

import type { DockMore } from "./DockMenu";
import { PendingActions } from "./PendingActions";
import { useChatSend } from "./useChatSend";

/** Одна фраза: что сделать, когда в этом канале ответить некуда. `edit` — это чинит смена канала в «Изменить». */
function chatWay(pending: B2bPending, chats: readonly B2bChat[]) {
  const same = chats.filter((item) => item.channel === pending.channel);
  if (same.some((item) => !item.linked)) return { text: "Нажмите «Это партнёр» у чата выше.", edit: false };
  if (pending.status !== "draft") return { text: "Чата нет: если письмо не ушло, отмените его в «Ещё».", edit: false };
  const why = same.some((item) => item.leftPartnership) ? "Лид не в «Сотрудничестве»"
    : same.some((item) => item.excluded) ? "Чат стал клиентским" : `Партнёр не писал в ${B2B_CHANNEL_LABELS[pending.channel]}`;
  return { text: `${why}: выберите почту в «Изменить».`, edit: true };
}

/**
 * Письмо, которое ждёт человека, — так, как его увидит партнёр: кому, тема, текст. Почта: «Открыть в почте» (одобряет
 * и открывает) → «Отметить отправленным». Ящик подключён — «Одобрить и отправить» отсюда, получатель и тема видны до
 * нажатия. WhatsApp и Instagram: «Отправить» в чат, номер которого виден до нажатия.
 * Кнопки стоят на месте, длинный текст прокручивается над ними.
 * Когда слать некуда, это сказано один раз, в строке «Кому», а вместо выключенной кнопки стоит то, что это чинит.
 */
export function PendingLetter({ partnerId, pending, chats, contacts, thread, gmail = null, readOnly, onEdit, onDone, onFail, more }: Readonly<{
  partnerId: string; pending: B2bPending; chats: readonly B2bChat[]; contacts: readonly B2bContact[];
  gmail?: B2bGmailSend | null;
  /** Тема переписки: ответ «Re: …» с ней же тему не повторяет. */
  thread: string | null; readOnly: boolean; onEdit: () => void;
  /** Шаг сделан, кнопка исчезнет: фокус забирает хозяин и называет итог. */
  onDone: (said: string) => void;
  /** Отказ или ошибка; `null` — начат новый шаг. */
  onFail: (text: string | null) => void; more: DockMore;
}>) {
  const chat = useChatSend(partnerId, pending, chats, () => onDone("Отправлено"), onFail);
  const email = contacts.find((contact) => contact.channel === "email" && !contact.closed) ?? null;
  const mail = pending.channel === "email";
  // Исход прошлой отправки неизвестен: предупреждаем и не предлагаем отправить ещё раз, даже если ящик уже отключён.
  const unknown = mail && gmail?.attempt === "unknown";
  // Одобренное письмо без темы из ящика не уйдёт, а тему уже не поправить: остаётся путь через свою почту.
  const untitled = mail && gmail?.connected === true && !gmail.subject && pending.status === "approved";
  const viaGmail = mail && gmail?.connected && !untitled ? gmail : null;
  const [picked, setPicked] = useState<string | null>(null);
  const to = !viaGmail ? null : picked && viaGmail.addresses.includes(picked) ? picked : viaGmail.defaultTo ?? viaGmail.addresses[0] ?? null;
  const toName = contacts.find((contact) => contact.channel === "email" && contact.value.toLowerCase() === to)?.personName ?? null;
  // Из ящика письмо уходит ровно с этой темой: показываем её всегда.
  const subject = viaGmail ? viaGmail.subject : pending.subject && !b2bRepeatsSubject(pending.subject, thread) ? pending.subject : null;
  // Пока исход не ясен, в «Кому» стоит адрес той отправки, а не выбор нового.
  const tried = mail && (gmail?.attempt === "unknown" || gmail?.attempt === "sending") ? gmail.attemptTo : null;
  // Другие причины отказа («Не писать» и т. п.) важнее: тогда добавлять почту незачем.
  const nowhere = pending.refusal === null || pending.refusal === "no_address" || pending.refusal === "chat_not_started";
  const missing = nowhere && (mail ? (viaGmail ? !to : !email) : !chat.target);
  const way = missing && !mail ? chatWay(pending, chats) : null;
  const fix = !missing ? null : mail ? "address" : way?.edit ? "channel" : "other";
  // Почта у партнёра есть, но добавил её агент: на такой адрес не шлём, пока человек не подтвердит.
  const unconfirmed = missing && viaGmail ? viaGmail.unconfirmed[0] ?? null : null;
  return (
    <section aria-labelledby="b2b-pending" className="flex min-h-0 flex-col gap-3">
      <div className="flex shrink-0 flex-wrap items-baseline gap-x-2">
        <h3 id="b2b-pending" className="t-section text-fg">{B2B_KIND_OF_MESSAGE_LABELS[pending.kind]}</h3>
        <span className="t-meta text-fg-2">{pending.status === "draft" ? (pending.author === "agent" ? "черновик агента" : "черновик") : "одобрено"}</span>
      </div>
      <dl className="t-body-compact grid shrink-0 grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1">
        <dt className="text-fg-3">Кому</dt>
        <dd className="min-w-0 break-words text-fg">
          {tried ? <span className="[overflow-wrap:anywhere]">{tried}</span> : unconfirmed ? (
            <span className="flex flex-wrap gap-x-2">
              <span className="min-w-0 [overflow-wrap:anywhere] text-fg-2">{unconfirmed}</span>
              <span className="text-danger">добавил агент, не подтверждён</span>
            </span>
          ) : missing ? <span className="text-danger">{mail ? "нет почты" : readOnly ? "нет чата, куда ответить" : way?.text}</span> : to && viaGmail ? (
            viaGmail.addresses.length > 1 && !readOnly ? (
              <NativeSelect aria-label="Кому" value={to} onChange={(event) => setPicked(event.target.value)}>
                {viaGmail.addresses.map((address) => <option key={address} value={address}>{address}</option>)}
              </NativeSelect>
            ) : (
              <span className="flex flex-wrap gap-x-2">
                {toName ? <span>{toName}</span> : null}
                <span className="min-w-0 [overflow-wrap:anywhere] text-fg-2">{to}</span>
              </span>
            )
          ) : mail ? (email ? (
            <span className="flex flex-wrap gap-x-2">
              {email.personName ? <span>{email.personName}</span> : null}
              <span className="min-w-0 [overflow-wrap:anywhere] text-fg-2">{email.value}</span>
            </span>
          ) : "нет почты") : chat.targets.length > 1 && !readOnly ? (
            <NativeSelect aria-label="Уйдёт в чат" value={chat.target?.conversationId} onChange={(event) => chat.pick(event.target.value)}>
              {chat.targets.map((item) => <option key={item.conversationId} value={item.conversationId}>{item.label}</option>)}
            </NativeSelect>
          ) : chat.target ? `чат ${B2B_CHANNEL_LABELS[chat.target.channel]} ${chat.target.label ?? ""}` : "нет чата, куда ответить"}
        </dd>
        {subject ? <><dt className="text-fg-3">Тема</dt><dd className="t-item min-w-0 break-words text-fg">{subject}</dd></>
          : viaGmail ? <><dt className="text-fg-3">Тема</dt><dd className="text-danger">нет темы: добавьте в «Изменить»</dd></>
          : untitled ? <><dt className="text-fg-3">Тема</dt><dd className="text-danger">нет темы: из ящика не отправить</dd></> : null}
      </dl>
      <div role="region" aria-label="Текст письма" tabIndex={0} className="min-h-6 overflow-y-auto focus-visible:-outline-offset-2!">
        <p className="t-body max-w-[68ch] whitespace-pre-wrap break-words text-fg">{pending.body}</p>
      </div>
      {pending.refusal && !missing ? (
        <p className="t-body-compact flex shrink-0 gap-2 text-danger">
          <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {B2B_REFUSAL_LABELS[pending.refusal] ?? B2B_ERROR_LABELS.unavailable}
        </p>
      ) : null}
      {unknown ? (
        <p className="t-body-compact flex shrink-0 gap-2 text-warn">
          <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          Не знаем, ушло ли письмо. Посмотрите «Отправленные» в Gmail: ушло — отметьте, нет — отмените и напишите заново.
        </p>
      ) : null}
      {readOnly ? null : (
        <PendingActions partnerId={partnerId} pending={pending} email={email?.value ?? null} chat={chat} fix={fix}
          gmail={viaGmail ? { send: viaGmail, to } : null} unknown={unknown} unconfirmed={unconfirmed} onEdit={onEdit}
          onDone={onDone} onFail={onFail} more={more} />
      )}
    </section>
  );
}
