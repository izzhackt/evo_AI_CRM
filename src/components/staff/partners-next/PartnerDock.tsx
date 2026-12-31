"use client";

import { PenLineIcon, ReplyIcon, StickyNoteIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import type { B2bChat, B2bContact, B2bMessageChannel, B2bMessageKind, B2bPartner, B2bPending } from "@/lib/v3/b2b";

import { NoteForm, ReplyForm, WriteForm } from "./ComposeForms";
import { PendingLetter } from "./PendingLetter";
import { StopControl } from "./StopControl";

/**
 * Низ переписки: письмо, которое ждёт решения, или строка «Написать». Поля открываются здесь же, под перепиской, а не
 * в окне поверх неё. При «Не писать» писать нельзя — остаются ответ, заметка и «Разрешить писать».
 */
export function PartnerDock({ partner, contacts, pending, chats, channel, kind, readOnly }: Readonly<{
  partner: B2bPartner; contacts: readonly B2bContact[]; pending: B2bPending | null; chats: readonly B2bChat[];
  channel: B2bMessageChannel; kind: B2bMessageKind; readOnly: boolean;
}>) {
  const [mode, setMode] = useState<"write" | "reply" | "note" | null>(null);
  const dock = useRef<HTMLDivElement>(null);
  // Поле закрылось — фокус остаётся под перепиской, а не уходит в начало страницы.
  const close = () => { setMode(null); dock.current?.focus(); };
  if (readOnly && !pending) return null;
  return (
    <div ref={dock} role="group" aria-label="Ответ партнёру" tabIndex={-1} className="max-h-[70%] shrink-0 overflow-y-auto border-t border-border bg-surface outline-none" data-testid="v3-partner-dock">
      {mode === "write" ? <WriteForm partnerId={partner.id} channel={channel} kind={kind} draft={pending} onClose={close} />
        : mode === "reply" ? <ReplyForm partnerId={partner.id} onClose={close} />
        : mode === "note" ? <NoteForm partnerId={partner.id} onClose={close} /> : (
          <>
            {pending ? (
              <PendingLetter key={pending.id} partnerId={partner.id} pending={pending} chats={chats} contacts={contacts}
                readOnly={readOnly} onEdit={() => setMode("write")} />
            ) : null}
            {readOnly ? null : (
              <div className={pending ? "flex flex-wrap gap-1 border-t border-border px-1 py-1.5" : "flex flex-wrap gap-2 px-5 py-3"}>
                {pending ? null : partner.doNotContact ? <StopControl partner={partner} /> : (
                  <Button onClick={() => setMode("write")}><PenLineIcon aria-hidden="true" />Написать</Button>
                )}
                <Button variant="ghost" onClick={() => setMode("reply")}><ReplyIcon aria-hidden="true" />Записать ответ</Button>
                <Button variant="ghost" onClick={() => setMode("note")}><StickyNoteIcon aria-hidden="true" />Заметка</Button>
              </div>
            )}
          </>
        )}
    </div>
  );
}
