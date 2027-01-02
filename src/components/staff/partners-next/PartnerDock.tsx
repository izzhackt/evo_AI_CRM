"use client";

import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  B2B_ERROR_LABELS, B2B_REFUSAL_LABELS, type B2bChat, type B2bContact, type B2bMessageChannel, type B2bMessageKind, type B2bPartner,
  type B2bPending,
} from "@/lib/v3/b2b";
import { b2bGmailRepeatsDoubt, type B2bGmailSend } from "@/lib/v3/b2b-gmail";
import { cn } from "@/lib/utils";

import { NoteForm, ReplyForm, WriteForm } from "./ComposeForms";
import { DockMenu, type DockMore } from "./DockMenu";
import { PendingLetter } from "./PendingLetter";
import { useB2bCommand } from "./useB2bCommand";

type Mode = "write" | "reply" | "note";

/**
 * Низ переписки: письмо, которое ждёт решения, или «Написать»; редкое — под «Ещё». Поля открываются здесь же, под перепиской, а не
 * в окне поверх неё. При «Не писать» писать нельзя — остаются ответ, заметка и «Разрешить писать».
 */
export function PartnerDock({ partner, contacts, pending, chats, channel, kind, thread, gmail = null, awaitingSince = null, tall = false,
  readOnly }: Readonly<{
  partner: B2bPartner; contacts: readonly B2bContact[]; pending: B2bPending | null; chats: readonly B2bChat[];
  /** Отправка из общего ящика, если он подключён. */
  gmail?: B2bGmailSend | null;
  channel: B2bMessageChannel; kind: B2bMessageKind; thread: string | null;
  /** Когда пришло входящее, на которое ещё не ответили. */
  awaitingSince?: string | null;
  /** Переписки ещё нет: читать выше нечего, и письму отдаётся вся колонка. */
  tall?: boolean; readOnly: boolean;
}>) {
  const { run, busy, message, setMessage } = useB2bCommand();
  const [mode, setMode] = useState<Mode | null>(null);
  // Письмо, для которого открыли поле: появилось другое или это уже одобрили — сохранять поверх него нельзя.
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  const dock = useRef<HTMLDivElement>(null);
  // Кнопка или поле исчезли — фокус остаётся под перепиской, а не уходит в начало страницы.
  const keepFocus = () => dock.current?.focus();
  // Итог шага, после которого кнопка пропадает, называется вслух (`role="status"`).
  const [said, say] = useState("");
  const done = (text: string) => { say(text); keepFocus(); };
  // Отказ показываем здесь: после него страница перечитывается, и письмо под кнопками может оказаться уже другим.
  const [refusal, setRefusal] = useState<string | null>(null);
  // Новый шаг (`null`) убирает и прежний отказ, и ошибку от «Не писать».
  const fail = (text: string | null) => { if (text === null) setMessage(null); setRefusal(text); };
  const open = (next: Mode) => { fail(null); setOpenedFor(pending?.id ?? null); setMode(next); };
  const close = () => { setMode(null); keepFocus(); };
  const changed = (pending?.id ?? null) !== openedFor || pending?.status === "approved";
  const more: DockMore = {
    onNote: () => open("note"),
    onStop: partner.doNotContact ? undefined : () => { if (!busy) { setRefusal(null); run("stop.set", { partnerId: partner.id }, keepFocus); } },
    // Отмечается то входящее, которое человек видит: пришедшее позже снова поставит партнёра в «Ждут вас».
    onNoReply: awaitingSince ? () => {
      if (busy) return;
      setRefusal(null);
      run("reply.not_needed", { partnerId: partner.id, through: awaitingSince }, () => done("Отмечено: ответ не нужен"));
    } : undefined,
  };
  // Причину исправили (добавили почту, привязали чат) — старый отказ с экрана уходит.
  const why = pending?.refusal ?? null;
  const [seen, setSeen] = useState(why);
  if (why !== seen) {
    setSeen(why);
    if (seen !== null) setRefusal(null);
  }
  const alert = refusal ?? message;
  // Причина уже написана в самом письме: после нажатия её не повторяем на экране, только читаем вслух.
  const repeated = (why !== null && (alert === B2B_REFUSAL_LABELS[why] || (why === "chat_not_started" && alert === B2B_ERROR_LABELS.no_chat)))
    || (alert !== null && b2bGmailRepeatsDoubt(alert, gmail));
  if (readOnly && !pending) return null;
  return (
    <div ref={dock} role="group" aria-label="Ответ партнёру" tabIndex={-1} data-testid="v3-partner-dock"
      className={cn("relative flex min-h-0 flex-col overflow-y-auto border-t border-border bg-surface outline-none", tall ? "max-h-full" : "max-h-[70%]")}>
      <p role="status" className="sr-only">{said}</p>
      {mode === "write" ? (
        <WriteForm partnerId={partner.id} channel={channel} kind={kind} draft={pending} onClose={close}
          blocked={changed ? "Письмо уже изменилось. Скопируйте текст, закройте поле и откройте его снова." : null} />
      ) : mode === "reply" ? <ReplyForm partnerId={partner.id} onClose={close} />
        : mode === "note" ? <NoteForm partnerId={partner.id} onClose={close} /> : null}
      {/* Письмо спрятано, а не снято: ключ отправки и выбранный чат живут в нём, иначе повтор ушёл бы вторым сообщением. */}
      <div hidden={mode !== null} className={cn("mx-auto min-h-0 w-full max-w-[44rem] flex-col px-5 py-4", mode === null ? "flex" : "hidden")}>
        {pending ? (
          <PendingLetter key={pending.id} partnerId={partner.id} pending={pending} chats={chats} contacts={contacts} thread={thread}
            gmail={gmail} readOnly={readOnly} onEdit={() => open("write")} onDone={done} onFail={fail} more={{ ...more, onReply: () => open("reply") }} />
        ) : (
          <div className="flex flex-wrap gap-2">
            {partner.doNotContact ? (
              <Button variant="outline" disabled={busy} onClick={() => { setRefusal(null); run("stop.clear", { partnerId: partner.id }); }}>
                {busy ? "Разрешаем…" : "Разрешить писать"}
              </Button>
            )
              : <Button onClick={() => open("write")}>Написать</Button>}
            <Button variant="outline" onClick={() => open("reply")}>Записать ответ</Button>
            <DockMenu {...more} />
          </div>
        )}
        {alert ? <p role="alert" className={repeated ? "sr-only" : "t-body-compact mt-2 shrink-0 text-danger"}>{alert}</p> : null}
      </div>
    </div>
  );
}
