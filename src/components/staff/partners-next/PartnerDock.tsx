"use client";

import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import type { B2bChat, B2bContact, B2bMessageChannel, B2bMessageKind, B2bPartner, B2bPending } from "@/lib/v3/b2b";

import { NoteForm, ReplyForm, WriteForm } from "./ComposeForms";
import { DockMenu, type DockMore } from "./DockMenu";
import { PendingLetter } from "./PendingLetter";
import { useB2bCommand } from "./useB2bCommand";

type Mode = "write" | "reply" | "note";

/**
 * Низ переписки: письмо, которое ждёт решения, или «Написать»; редкое — под «Ещё». Поля открываются здесь же, под перепиской, а не
 * в окне поверх неё. При «Не писать» писать нельзя — остаются ответ, заметка и «Разрешить писать».
 */
export function PartnerDock({ partner, contacts, pending, chats, channel, kind, readOnly }: Readonly<{
  partner: B2bPartner; contacts: readonly B2bContact[]; pending: B2bPending | null; chats: readonly B2bChat[];
  channel: B2bMessageChannel; kind: B2bMessageKind; readOnly: boolean;
}>) {
  const { run, busy, message } = useB2bCommand();
  const [mode, setMode] = useState<Mode | null>(null);
  // Письмо, для которого открыли поле: появилось другое или это уже одобрили — сохранять поверх него нельзя.
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  const dock = useRef<HTMLDivElement>(null);
  // Кнопка или поле исчезли — фокус остаётся под перепиской, а не уходит в начало страницы.
  const keepFocus = () => dock.current?.focus();
  const open = (next: Mode) => { setOpenedFor(pending?.id ?? null); setMode(next); };
  const close = () => { setMode(null); keepFocus(); };
  const changed = (pending?.id ?? null) !== openedFor || pending?.status === "approved";
  const more: DockMore = {
    onNote: () => open("note"),
    onStop: partner.doNotContact ? undefined : () => { if (!busy) run("stop.set", { partnerId: partner.id }, keepFocus); },
  };
  if (readOnly && !pending) return null;
  return (
    <div ref={dock} role="group" aria-label="Ответ партнёру" tabIndex={-1} data-testid="v3-partner-dock"
      className="max-h-[70%] min-h-0 overflow-y-auto border-t border-border bg-surface outline-none">
      {mode === "write" ? (
        <WriteForm partnerId={partner.id} channel={channel} kind={kind} draft={pending} onClose={close}
          blocked={changed ? "Письмо уже изменилось. Скопируйте текст, закройте поле и откройте его снова." : null} />
      ) : mode === "reply" ? <ReplyForm partnerId={partner.id} onClose={close} />
        : mode === "note" ? <NoteForm partnerId={partner.id} onClose={close} /> : null}
      {/* Письмо спрятано, а не снято: ключ отправки и выбранный чат живут в нём, иначе повтор ушёл бы вторым сообщением. */}
      <div hidden={mode !== null} className="mx-auto max-w-[44rem] px-5 py-4">
        {pending ? (
          <PendingLetter key={pending.id} partnerId={partner.id} pending={pending} chats={chats} contacts={contacts}
            readOnly={readOnly} onEdit={() => open("write")} onDone={keepFocus} more={{ ...more, onReply: () => open("reply") }} />
        ) : (
          <div className="flex flex-wrap gap-2">
            {partner.doNotContact ? <Button variant="outline" disabled={busy} onClick={() => run("stop.clear", { partnerId: partner.id })}>Разрешить писать</Button>
              : <Button onClick={() => open("write")}>Написать</Button>}
            <Button variant="outline" onClick={() => open("reply")}>Записать ответ</Button>
            <DockMenu {...more} />
          </div>
        )}
        {message ? <p role="alert" className="t-body-compact mt-2 text-danger">{message}</p> : null}
      </div>
    </div>
  );
}
