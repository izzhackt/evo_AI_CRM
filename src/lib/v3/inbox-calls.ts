import {
  callOutcomeText, callTalkText,
  type LeadCall, type LeadCallRecordings, type LeadCallsState,
} from "./telephony-lead-calls.ts";

/**
 * Звонки лида в ленте чата «WhatsApp» (владелец 26.12.2026): чистая часть без React и сервера. Что и кому отдавать,
 * решает база (`telephony_lead_calls_v1`); здесь — вид строки для чата, слова и склейка страниц.
 */
export type InboxCall = LeadCall & Readonly<{ recordings: LeadCallRecordings | null }>;

export type InboxCalls = Readonly<{ status: "ready" | "unavailable"; calls: readonly InboxCall[] }>;

/** null — звонки не читались или телефония выключена. В просмотре роли нет ни плеера, ни кнопок результата. */
export function toInboxCalls(state: LeadCallsState | null, preview: boolean): InboxCalls | null {
  if (state === null || state.status === "off") return null;
  if (state.status === "unavailable") return Object.freeze({ status: "unavailable", calls: Object.freeze([]) });
  return Object.freeze({
    status: "ready",
    calls: Object.freeze(state.calls.map((call): InboxCall => Object.freeze({
      ...call,
      resultEditable: !preview && call.resultEditable,
      recordings: preview ? null : state.recordings?.[call.callId] ?? null,
    }))),
  });
}

/** Однажды показанные звонки остаются, свежая строка заменяет прежнюю; состояние чтения — по последнему ответу. */
export function mergeInboxCalls(known: InboxCalls | null, next: InboxCalls | null): InboxCalls | null {
  if (next === null) return known;
  if (known === null) return next;
  const byId = new Map(known.calls.map((call) => [call.callId, call]));
  for (const call of next.calls) byId.set(call.callId, call);
  return Object.freeze({ status: next.status, calls: Object.freeze([...byId.values()]) });
}

/** Добавка к подписи чата для опроса: новый или изменившийся звонок меняет подпись. Без звонков — пусто. */
export function inboxCallSignatureParts(state: LeadCallsState | null): readonly (string | null)[] {
  if (state?.status === "unavailable") return ["calls:unavailable"];
  if (state?.status !== "ready") return [];
  return state.calls.flatMap((call) => [
    call.callId, call.state, call.outcome, call.talkSeconds === null ? null : String(call.talkSeconds),
    call.managerName, call.recording, call.resultCode, call.resultAt,
  ]);
}

/** Два последних звонка без итога: у них кнопки итога видны сразу, как в ленте лида. */
export function freshCallIds(calls: readonly InboxCall[]): ReadonlySet<string> {
  return new Set([...calls]
    .filter((call) => call.resultEditable && call.resultCode === null)
    .sort((left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt))
    .slice(0, 2)
    .map((call) => call.callId));
}

/** Итог звонка словами чата; `danger` — только пропущенный входящий. */
export function chatCallStatus(call: LeadCall): Readonly<{ text: string; danger: boolean }> {
  if (call.outcome === "answered") return { text: `Разговор · ${callTalkText(call)}`, danger: false };
  if (call.outcome === null) {
    const word = callOutcomeText(call);
    return { text: `${word.charAt(0).toUpperCase()}${word.slice(1)}`, danger: false };
  }
  return call.direction === "in" ? { text: "Пропущен", danger: true } : { text: "Не дозвонился", danger: false };
}

/** «От» и «Кому»: сотрудники по именам (кто говорил, а без ответа — кого или кто вызывал) и номер клиента. */
export function chatCallParties(call: LeadCall): Readonly<{
  staff: readonly string[];
  from: "staff" | "client";
  phone: string | null;
}> {
  const staff = call.managerName ? [call.managerName]
    : call.outcome === "answered" ? [] : [...new Set(call.participants.map((item) => item.name))];
  return { staff, from: call.direction === "out" ? "staff" : "client", phone: call.phone };
}
