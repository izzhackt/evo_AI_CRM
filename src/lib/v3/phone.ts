import { isCalendarDay, LEAD_CALL_RESULT_CODES, type LeadCallResultCode } from "./telephony-lead-calls.ts";

/**
 * Телефон сотрудника в CRM (владелец 29.12.2026; docs/design/v3/references/2026-12-29-phone-panel.md): чистый контракт —
 * формы ответов базы, слова и правила окна звонка, без React и без сервера. Что показать, решает база
 * (`platform.telephony_phone_state_v1`): только звонки, в которых звонит телефон самого сотрудника.
 *
 * Чтение терпимое: незнакомые лишние поля не мешают (база может обновиться раньше открытой вкладки), а строка без
 * обязательного поля пропускается целиком — окно с выдуманным состоянием хуже отсутствующего.
 */
export const PHONE_STATE_URL = "/api/v3/telephony/phone";
export const PHONE_CALLS_URL = "/api/v3/telephony/calls";

export const PHONE_PHASES = ["ringing", "dialing", "talking", "ended"] as const;
export type PhonePhase = (typeof PHONE_PHASES)[number];
export type PhoneDirection = "in" | "out";

/** Кто на линии: `hidden` — клиент есть, но его лид сотруднику не открыт; имени тогда нет. */
export type PhoneContact = Readonly<{
  kind: "known" | "hidden" | "ambiguous" | "unknown";
  name: string | null;
  leadId: string | null;
  stage: string | null;
  ownerName: string | null;
}>;

export type PhoneCall = Readonly<{
  callId: string;
  direction: PhoneDirection;
  phase: PhonePhase;
  phone: string | null;
  line: string | null;
  startedAt: string;
  acceptedAt: string | null;
  endedAt: string | null;
  /** null — ВАТС ещё не прислала исход. */
  outcome: string | null;
  resultCode: LeadCallResultCode | null;
  callbackOn: string | null;
  resultEditable: boolean;
  linkable: boolean;
  contact: PhoneContact;
}>;

/** Набор принят, событий ВАТС о нём ещё нет. */
export type PhoneDial = Readonly<{ dialRequestId: string; status: string; phone: string | null; startedAt: string; contact: PhoneContact }>;

export type PhoneState = Readonly<{
  /** Сотрудник сопоставлен с внутренним номером ВАТС. */
  mapped: boolean;
  /** Набор открыт (флаги включены, нет паузы исходящих). */
  canDial: boolean;
  /** Сколько номеров ждёт перезвона за сутки. */
  missed: number;
  dial: PhoneDial | null;
  calls: readonly PhoneCall[];
}>;

/** Последний звонок. `other` — на вызов ответил коллега. `open` — пропущенный, которому ещё не перезвонили. */
export type RecentCall = Readonly<{
  callId: string;
  direction: PhoneDirection;
  kind: "talked" | "other" | "missed" | "no_answer";
  startedAt: string;
  phone: string | null;
  talkSeconds: number | null;
  open: boolean;
  contact: PhoneContact;
}>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
type Row = Record<string, unknown>;

function record(value: unknown): Row | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Row : null;
}
function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}
function id(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value : null;
}
function instant(value: unknown): string | null {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null;
}
function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? value as T : null;
}
function rows<T>(value: unknown, read: (row: unknown) => T | null): readonly T[] {
  return Array.isArray(value) ? value.map(read).filter((row): row is T => row !== null) : [];
}

function readContact(value: unknown): PhoneContact {
  const row = record(value) ?? {};
  const kind = oneOf(row.kind, ["known", "hidden", "ambiguous", "unknown"] as const) ?? "hidden";
  const known = kind === "known";
  return {
    kind,
    name: known ? text(row.name) : null,
    leadId: known ? id(row.leadId) : null,
    stage: known ? text(row.stage) : null,
    ownerName: known ? text(row.ownerName) : null,
  };
}

function readCall(value: unknown): PhoneCall | null {
  const row = record(value);
  const callId = id(row?.callId);
  const direction = oneOf(row?.direction, ["in", "out"] as const);
  const phase = oneOf(row?.phase, PHONE_PHASES);
  const startedAt = instant(row?.startedAt);
  if (!row || !callId || !direction || !phase || !startedAt) return null;
  return {
    callId, direction, phase, startedAt,
    phone: text(row.phone),
    line: text(row.line),
    acceptedAt: instant(row.acceptedAt),
    endedAt: instant(row.endedAt),
    outcome: text(row.outcome),
    resultCode: oneOf(row.resultCode, LEAD_CALL_RESULT_CODES),
    callbackOn: isCalendarDay(row.callbackOn) ? row.callbackOn : null,
    resultEditable: row.resultEditable === true,
    linkable: row.linkable === true,
    contact: readContact(row.contact),
  };
}

function readDial(value: unknown): PhoneDial | null {
  const row = record(value);
  const dialRequestId = id(row?.dialRequestId);
  const startedAt = instant(row?.startedAt);
  if (!row || !dialRequestId || !startedAt) return null;
  return { dialRequestId, startedAt, status: text(row.status) ?? "requested", phone: text(row.phone), contact: readContact(row.contact) };
}

/** Состояние телефона; null — телефона у сотрудника нет (флаг выключен или нет права) или ответ не прочитан. */
export function readPhoneStateBody(value: unknown): PhoneState | null {
  const row = record(value);
  if (!row || row.enabled !== true) return null;
  const missed = row.missed;
  return {
    mapped: row.mapped === true,
    canDial: row.canDial === true,
    missed: typeof missed === "number" && Number.isSafeInteger(missed) && missed > 0 ? missed : 0,
    dial: readDial(row.dial),
    calls: rows(row.calls, readCall),
  };
}

export function readRecentCalls(value: unknown): readonly RecentCall[] | null {
  if (!Array.isArray(value)) return null;
  return rows(value, (item) => {
    const row = record(item);
    const callId = id(row?.callId);
    const direction = oneOf(row?.direction, ["in", "out"] as const);
    const kind = oneOf(row?.kind, ["talked", "other", "missed", "no_answer"] as const);
    const startedAt = instant(row?.startedAt);
    if (!row || !callId || !direction || !kind || !startedAt) return null;
    const talk = row.talkSeconds;
    return {
      callId, direction, kind, startedAt,
      phone: text(row.phone),
      talkSeconds: typeof talk === "number" && Number.isSafeInteger(talk) && talk >= 0 ? talk : null,
      open: row.open === true,
      contact: readContact(row.contact),
    };
  });
}

/** Кого показать заголовком окна: имя, иначе номер. Номер из телефонной сети всегда рядом. */
export function phoneTitle(call: Readonly<{ phone: string | null; contact: PhoneContact }>): string {
  return call.contact.name ?? call.phone ?? "Номер скрыт";
}

/** Одна строка о том, кто это, когда лида показать нельзя или его нет. */
export function phoneContactNote(contact: PhoneContact): string | null {
  switch (contact.kind) {
    case "known": return null;
    case "hidden": return "Клиент есть в CRM, его ведёт другой сотрудник.";
    case "ambiguous": return "Этот номер записан у нескольких клиентов. Найдите нужного через поиск.";
    case "unknown": return "Этого номера нет в CRM.";
  }
}

/** Состояние звонка словами. Исход называется, только когда его сказала ВАТС. */
export function phoneStateText(call: Pick<PhoneCall, "direction" | "phase" | "outcome">): string {
  switch (call.phase) {
    case "ringing": return "Входящий звонок";
    case "dialing": return "Набираем клиента";
    // У исходящего ВАТС сообщает, что трубку взял сотрудник; ответил ли клиент, известно только после звонка.
    case "talking": return call.direction === "in" ? "Разговор" : "На линии";
    case "ended":
      if (call.outcome === null || call.outcome === "answered" || call.outcome === "no_answer_unknown") return "Звонок завершён";
      if (call.outcome === "busy") return "Занято";
      if (call.outcome === "not_found") return "Номер не существует";
      if (call.outcome === "not_allowed") return "ВАТС не разрешила звонок";
      return call.direction === "out" ? "Клиент не ответил" : "Звонок завершён";
  }
}

/** Набор без события ВАТС. Звонит сначала сам сотрудник — это и сказано. */
export function phoneDialText(status: string): string {
  return status === "unconfirmed"
    ? "ВАТС не подтвердила звонок. Проверьте свой телефон."
    : "Возьмите трубку: сначала звонит ваш телефон.";
}

export function recentCallText(call: Pick<RecentCall, "direction" | "kind">): string {
  switch (call.kind) {
    case "talked": return call.direction === "in" ? "Входящий" : "Исходящий";
    case "other": return "Ответил другой сотрудник";
    case "missed": return "Пропущенный";
    case "no_answer": return "Не ответил";
  }
}

/** Секунды разговора: «0:42», «12:05», «1:02:09». */
export function phoneDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const two = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return hours > 0 ? `${hours}:${two(minutes)}:${two(total % 60)}` : `${minutes}:${two(total % 60)}`;
}

/** Заголовок вкладки, пока звонит входящий: сотрудник видит звонок и из другой вкладки. */
export function phoneTabTitle(calls: readonly PhoneCall[]): string | null {
  const ringing = calls.find((call) => call.phase === "ringing");
  return ringing ? `Звонок: ${phoneTitle(ringing)}` : null;
}

/** Звонки, которые сотрудник не закрыл и не скрыл. Живой разговор закрыть нельзя, только свернуть. */
export function openPhoneCalls(calls: readonly PhoneCall[], dismissed: ReadonlySet<string>): readonly PhoneCall[] {
  return calls.filter((call) => !dismissed.has(phoneDismissKey(call)));
}

/** Окна на экране: идущие звонки, а когда их нет — один последний завершённый. Стопка окон закрыла бы страницу и форму лида. */
export function visiblePhoneCalls(open: readonly PhoneCall[], dialling: boolean): readonly PhoneCall[] {
  const live = open.filter((call) => call.phase !== "ended");
  if (live.length > 0 || dialling) return live;
  return [...open].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)).slice(0, 1);
}

/** Скрытые, но ещё нужные: идущий звонок и завершённый разговор без итога. Остальное есть в «Звонках». */
export function returnablePhoneCalls(calls: readonly PhoneCall[], shown: readonly PhoneCall[]): readonly PhoneCall[] {
  return calls.filter((call) => !shown.includes(call) && (call.phase !== "ended" || (call.resultEditable && call.resultCode === null)));
}

/** «Скрыть» относится к этапу: скрытый входящий вернётся окном разговора, если трубку взяли. */
export function phoneDismissKey(call: Pick<PhoneCall, "callId" | "phase">): string {
  return `${call.callId}:${call.phase}`;
}

export const PHONE_POLL_ACTIVE_MS = 2_000;
export const PHONE_POLL_VISIBLE_MS = 3_000;
export const PHONE_POLL_HIDDEN_MS = 10_000;
const PHONE_POLL_MAX_MS = 60_000;

/**
 * Через сколько спросить снова. Входящий звонит секунды, поэтому видимая вкладка спрашивает раз в 3 с (во время звонка — 2 с),
 * скрытая — раз в 10 с: звонок виден в её заголовке. После сбоя пауза удваивается до минуты.
 */
export function phonePollDelay(input: Readonly<{ visible: boolean; active: boolean; failures: number }>): number {
  const base = !input.visible ? PHONE_POLL_HIDDEN_MS : input.active ? PHONE_POLL_ACTIVE_MS : PHONE_POLL_VISIBLE_MS;
  return Math.min(base * 2 ** Math.min(Math.max(0, input.failures), 6), PHONE_POLL_MAX_MS);
}

/** Введённое похоже на номер (а не на имя для поиска): цифры и знаки номера, цифр не меньше девяти. */
export function typedPhone(value: string): string | null {
  const typed = value.trim();
  if (!/^\+?[\d\s()./-]+$/u.test(typed) || typed.length > 40) return null;
  const digits = typed.replace(/\D/gu, "");
  return digits.length >= 9 && digits.length <= 15 ? typed : null;
}
