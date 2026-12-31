"use client";

import { Button } from "@/components/ui/button";
import { b2bMailto, type B2bPending } from "@/lib/v3/b2b";

import { DockMenu, type DockMore } from "./DockMenu";
import type { ChatSend } from "./useChatSend";
import { useB2bCommand } from "./useB2bCommand";

/** Одно красное действие — следующий шаг письма; рядом один сосед, редкое — под «Ещё». */
export function PendingActions({ pending, email, chat, onEdit, onDone, more }: Readonly<{
  pending: B2bPending; email: string | null; chat: ChatSend; onEdit: () => void; onDone: () => void; more: DockMore;
}>) {
  const { run, busy, message, setMessage } = useB2bCommand();
  const draft = pending.status === "draft";
  const blocked = pending.refusal !== null;
  const locked = busy || chat.sending;
  const mail = pending.channel === "email";
  const alert = message ?? chat.notice;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {mail ? (
          draft ? <Button onClick={() => run("draft.approve", { messageId: pending.id }, onDone)} disabled={busy || blocked}>Одобрить</Button>
            : email && !blocked ? <Button asChild><a href={b2bMailto(email, pending.subject, pending.body)}>Открыть письмо</a></Button> : null
        ) : (
          <Button onClick={() => { setMessage(null); chat.send(); }} disabled={locked || !chat.target || blocked}>
            {chat.sending ? "Отправляем…" : draft ? "Одобрить и отправить" : "Отправить в чат"}
          </Button>
        )}
        {draft ? <Button variant="outline" onClick={onEdit} disabled={locked}>Изменить</Button> : (
          // Неясный исход чата проверяют в Inbox: ушло — отмечают здесь, повторно не отправляя.
          <Button variant="outline" onClick={() => run("message.sent", { messageId: pending.id, via: mail ? "manual" : "inbox" }, onDone)} disabled={locked}>
            {mail ? "Отметить отправленным" : "Уже отправлено"}
          </Button>
        )}
        <DockMenu {...more} disabled={locked} onDiscard={() => run("draft.discard", { messageId: pending.id }, onDone)} />
      </div>
      {alert ? <p role="alert" className="t-body-compact text-danger">{alert}</p> : null}
    </>
  );
}
