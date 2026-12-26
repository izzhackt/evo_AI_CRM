import { Icon } from "@/components/icons";
import { LeadCallRecording } from "@/components/staff/profile/LeadCallRecording";
import { LeadCallResult } from "@/components/staff/profile/LeadCallResult";
import { leadCallRow } from "@/components/staff/profile/lead-work-view";
import { shortPersonName } from "@/components/staff/queue/person-name";
import { chatCallParties, chatCallStatus, type InboxCall } from "@/lib/v3/inbox-calls";
import { callbackDayBounds, callRecordingItems, callRecordingText, type CallRecordingItem } from "@/lib/v3/telephony-lead-calls";
import { chatDayKey, chatTime } from "@/lib/v3/whatsapp-chat";

/** Плеер там, где база разрешила; записи не читались (или просмотр роли) — только слова о состоянии. */
function recordingItems(call: InboxCall): readonly CallRecordingItem[] {
  if (call.recordings) return callRecordingItems(call.recordings);
  const words = callRecordingText(call.recording);
  return words ? [{ kind: "text", text: words }] : [];
}

/**
 * Звонок в ленте чата (владелец 26.12.2026): карточка в рамке, не похожая на пузырь. Исходящий справа, входящий
 * слева. Запись и результат — те же блоки, что в ленте лида.
 */
export function InboxCallCard({ call, readAt, defaultOpen }: Readonly<{ call: InboxCall; readAt: string; defaultOpen: boolean }>) {
  const outgoing = call.direction === "out";
  const row = leadCallRow(call, new Date(readAt), call.recordings);
  const status = chatCallStatus(call);
  const parties = chatCallParties(call);
  const time = chatTime(call.startedAt);
  const staff = parties.staff.length > 0
    ? <span title={parties.staff.join(", ")}>{parties.staff.map(shortPersonName).join(", ")}</span>
    : null;
  const client = parties.phone ? <span className="tabular-nums">{parties.phone}</span> : null;
  const [from, to] = parties.from === "staff" ? [staff, client] : [client, staff];
  const items = recordingItems(call);
  return (
    <li className={`flex ${outgoing ? "justify-end" : "justify-start"}`} data-testid="v3-inbox-call" data-direction={call.direction}>
      <div className="w-[min(24rem,max(90%,20rem))] min-w-0 max-w-full rounded-card border border-border bg-surface px-3 py-2">
        <p className="flex items-center gap-2">
          <span className="inline-flex shrink-0 items-start text-fg-2" aria-hidden="true">
            <Icon name="phone" size={16} />
            <Icon name={outgoing ? "call-out" : "call-in"} size={12} />
          </span>
          <span className="min-w-0 flex-1 t-label text-fg">{row.title}</span>
          <time dateTime={call.startedAt} className="shrink-0 t-meta tabular-nums text-fg-3">{time}</time>
        </p>
        <p className={`mt-1 t-body-compact ${status.danger ? "text-danger" : "text-fg"}`}>{status.text}</p>
        {from || to ? (
          <p className="flex flex-wrap gap-x-3 break-words t-meta text-fg-2">
            {from ? <span>От: {from}</span> : null}
            {to ? <span>Кому: {to}</span> : null}
          </p>
        ) : null}
        {items.length > 0 ? <LeadCallRecording items={items} /> : null}
        {call.resultEditable ? (
          <LeadCallResult callId={call.callId} callName={`${row.title}, ${time}`} code={call.resultCode} callbackOn={call.callbackOn}
            resultLabel={row.resultLabel} callbackLabel={row.callbackLabel} pressWords={row.pressWords}
            defaultOpen={defaultOpen} bounds={callbackDayBounds(chatDayKey(readAt))} labelHidden />
        ) : row.result && call.resultCode !== "no_answer" ? <p className="mt-1 break-words t-meta text-fg-2">{row.result}</p> : null}
      </div>
    </li>
  );
}
