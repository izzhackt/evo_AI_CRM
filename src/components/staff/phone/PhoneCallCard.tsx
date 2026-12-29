"use client";

import Link from "next/link";
import { useState } from "react";

import { Icon } from "@/components/icons";
import { phoneStateText, phoneTitle, type PhoneCall } from "@/lib/v3/phone";
import { callbackDayBounds, callPressWords, callResultText } from "@/lib/v3/telephony-lead-calls";
import { chatDayKey, chatTime } from "@/lib/v3/whatsapp-chat";

import { leadDay } from "../profile/lead-work-view";
import { LeadCallResult } from "../profile/LeadCallResult";
import { LeadNoteComposer } from "../profile/LeadNoteComposer";
import { QUEUE_CONFIRM, QUEUE_SECONDARY } from "../queue/queue-buttons";
import { PhoneContactBlock } from "./PhoneContactBlock";
import { PhoneLeadSheet } from "./PhoneLeadSheet";
import { usePhone } from "./PhoneProvider";
import { PhoneTimer } from "./PhoneTimer";

/** Один звонок: кто, что происходит, переход в карточку; в разговоре — заметка, после него — заметка и итог. */
export function PhoneCallCard({ call }: Readonly<{ call: PhoneCall }>) {
  const context = usePhone();
  const [creating, setCreating] = useState(false);
  const [noteRequestId] = useState(() => crypto.randomUUID());
  if (!context) return null;
  const { contact } = call;
  const ended = call.phase === "ended";
  const spoke = call.phase === "talking" || ended;
  const canCreate = context.canCreateLead && call.linkable && contact.kind === "unknown";
  const today = chatDayKey(new Date().toISOString());
  const result = callResultText(call, (day) => leadDay(day, today));
  const state = (
    <span className="inline-flex items-center gap-2 t-label text-fg">
      <Icon name={call.direction === "in" ? "call-in" : "call-out"} size={16} className="shrink-0 text-fg-2" />
      {phoneStateText(call)}
      {call.phase === "talking" && call.acceptedAt ? <PhoneTimer since={call.acceptedAt} offsetMs={context.offsetMs} /> : null}
    </span>
  );
  const close = (
    <button type="button" onClick={() => context.hide(call)} aria-label={ended ? "Закрыть окно звонка" : "Скрыть окно звонка"} title={ended ? "Закрыть" : "Скрыть"}
      className="-my-2 -me-2 inline-flex size-11 shrink-0 items-center justify-center rounded-ctl text-fg-2 hover:bg-surface-2 hover:text-fg">
      <Icon name={ended ? "x" : "minimize"} size={18} />
    </button>
  );
  return (
    <section aria-label={`${phoneStateText(call)}: ${phoneTitle(call)}`} data-testid="v3-phone-call" data-phase={call.phase}
      className="rounded-card border border-border bg-surface p-4 shadow-evo-lg">
      <PhoneContactBlock title={phoneTitle(call)} phone={call.phone} contact={contact} state={state} action={close} />
      {call.phase === "ringing" && call.line ? <p className="mt-1 t-meta text-fg-2">Линия: {call.line}</p> : null}
      {contact.leadId || canCreate ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {contact.leadId ? <Link href={`/profile?id=${contact.leadId}`} className={call.phase === "ringing" ? QUEUE_CONFIRM : QUEUE_SECONDARY}>Открыть карточку</Link> : null}
          {canCreate ? <button type="button" className={QUEUE_CONFIRM} onClick={() => setCreating(true)}>Создать лида</button> : null}
        </div>
      ) : null}
      {spoke && contact.leadId ? (
        <div className="mt-3">
          <LeadNoteComposer subject={{ leadId: contact.leadId, studentCaseId: null }} requestId={noteRequestId} fieldId={`phone-note-${call.callId}`} />
        </div>
      ) : null}
      {ended && call.resultEditable ? (
        <LeadCallResult key={`${call.callId}:${call.resultCode ?? ""}:${call.callbackOn ?? ""}`} callId={call.callId}
          callName={`${phoneTitle(call)}, ${chatTime(call.startedAt)}`} code={call.resultCode} callbackOn={call.callbackOn} resultLabel={result}
          callbackLabel={call.resultCode === "callback" ? result : null} pressWords={callPressWords(call.direction)}
          defaultOpen={call.resultCode === null} bounds={callbackDayBounds(today)} />
      ) : null}
      {creating && call.phone ? <PhoneLeadSheet call={call} phone={call.phone} onClose={() => setCreating(false)} /> : null}
    </section>
  );
}
