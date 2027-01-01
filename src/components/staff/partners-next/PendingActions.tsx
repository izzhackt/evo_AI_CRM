"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { b2bMailto, type B2bOperation, type B2bPending } from "@/lib/v3/b2b";

import { ContactForm } from "./ContactForm";
import { DockMenu, type DockMore } from "./DockMenu";
import type { ChatSend } from "./useChatSend";
import { useB2bCommand } from "./useB2bCommand";

/** Открывает письмо в почте человека. Ссылку нажимает код: сначала письмо должен принять сервер. */
function openMail(href: string) {
  const link = document.createElement("a");
  link.href = href;
  document.body.append(link);
  link.click();
  link.remove();
}

/** Одно красное действие — следующий шаг письма; рядом один сосед, редкое — под «Ещё». */
export function PendingActions({ partnerId, pending, email, chat, fix, onEdit, onDone, onFail, more }: Readonly<{
  partnerId: string; pending: B2bPending; email: string | null; chat: ChatSend;
  /** Слать некуда: добавить почту, сменить канал в «Изменить» или исправить в другом месте. */
  fix: "address" | "channel" | "other" | null;
  onEdit: () => void; onDone: (said: string) => void;
  /** Отказ или ошибка; `null` — начат новый шаг. Показывает хозяин: после отказа письмо может смениться. */
  onFail: (text: string | null) => void; more: DockMore;
}>) {
  const { run, busy } = useB2bCommand();
  const [doing, setDoing] = useState<B2bOperation | null>(null);
  const draft = pending.status === "draft";
  const blocked = pending.refusal !== null;
  const locked = busy || chat.sending;
  const mail = pending.channel === "email";
  const letter = email && !blocked ? b2bMailto(email, pending.subject, pending.body) : null;
  const step = (operation: B2bOperation, payload: Record<string, unknown>, done: () => void) => {
    setDoing(operation);
    onFail(null);
    run(operation, payload, done, onFail);
  };
  // Один шаг человека: то же нажатие одобряет черновик и открывает письмо — только если сервер согласился.
  const approveAndOpen = () => { if (letter) step("draft.approve", { messageId: pending.id }, () => { openMail(letter); onDone("Письмо одобрено"); }); };
  const sent = () => step("message.sent", { messageId: pending.id, via: mail ? "manual" : "inbox" }, () => onDone("Отмечено отправленным"));
  const marking = busy && doing === "message.sent";
  // Текст письма пропадёт: сначала спрашиваем и называем, какое.
  const discard = () => {
    const name = pending.subject ? ` «${pending.subject}»` : "";
    const ask = draft ? `Отменить письмо${name}? Черновик исчезнет, партнёр его не получит.`
      : `Отменить письмо${name}? Если оно уже ушло, не отменяйте, а отметьте отправку.`;
    if (window.confirm(ask)) step("draft.discard", { messageId: pending.id }, () => onDone("Письмо отменено"));
  };
  const addMail = fix === "address" ? (
    <ContactForm partnerId={partnerId} only="email" trigger={<Button disabled={locked}>Добавить почту</Button>} onClosed={() => onDone("Почта добавлена")} />
  ) : null;
  return (
    <div className="flex shrink-0 flex-wrap gap-2">
      {mail ? (
        draft ? addMail ?? <Button onClick={approveAndOpen} disabled={busy || !letter}>{busy && doing === "draft.approve" ? "Открываем…" : "Открыть в почте"}</Button> : (
          <>
            {addMail}
            {/* Первой — тихая: лишнее второе нажатие на том же месте только снова откроет почту, а не отметит неотправленное. */}
            {letter ? <Button asChild variant="outline"><a href={letter}>Открыть ещё раз</a></Button> : null}
            <Button variant={blocked || addMail ? "outline" : "default"} onClick={sent} disabled={locked}>{marking ? "Отмечаем…" : "Отметить отправленным"}</Button>
          </>
        )
      ) : fix ? null : (
        <Button onClick={() => { onFail(null); chat.send(); }} disabled={locked || !chat.target || blocked}>
          {chat.sending ? "Отправляем…" : "Отправить"}
        </Button>
      )}
      {draft ? <Button variant={fix === "channel" ? "default" : "outline"} onClick={onEdit} disabled={locked}>Изменить</Button>
        // Неясный исход чата проверяют в Inbox: ушло — отмечают здесь, повторно не отправляя.
        : mail ? null : <Button variant="outline" onClick={sent} disabled={locked}>{marking ? "Отмечаем…" : "Уже отправлено"}</Button>}
      <DockMenu {...more} disabled={locked} onDiscard={discard} />
    </div>
  );
}
