/**
 * Рассылка из воронки продаж (миграция 481). Общий договор сервера и браузера: статусы, коды и разбор ответов базы.
 * Чистый модуль без серверных импортов.
 */
import { QUICK_REPLY_FILE_PREFIX } from "./quick-replies.ts";

/** Предел текста одного сообщения — как у ручного ответа в чате (`PLATFORM_WHATSAPP_TEXT_LIMIT`). */
export const FUNNEL_BROADCAST_TEXT_LIMIT = 3_000;
/** Предел людей в одном запуске — как у чтения воронки. */
export const FUNNEL_BROADCAST_MAX_LEADS = 4_000;

export const FUNNEL_BROADCAST_STATUSES = ["running", "paused", "stopped", "finished"] as const;
export type FunnelBroadcastStatus = (typeof FUNNEL_BROADCAST_STATUSES)[number];

export const FUNNEL_BROADCAST_RECIPIENT_STATUSES = ["queued", "sending", "sent", "failed", "unknown", "skipped"] as const;
export type FunnelBroadcastRecipientStatus = (typeof FUNNEL_BROADCAST_RECIPIENT_STATUSES)[number];

/** Почему сейчас никому не уходит. Постоянные коды; слова на экране — в компонентах. */
export const FUNNEL_BROADCAST_HOLD_REASONS = [
  "admin", "switch_off", "failures", "creator_not_admin",
  "outside_hours", "daily_limit", "channel_not_ready", "sender_offline",
] as const;
export type FunnelBroadcastHoldReason = (typeof FUNNEL_BROADCAST_HOLD_REASONS)[number];

export const FUNNEL_BROADCAST_CONTROLS = ["pause", "resume", "stop"] as const;
export type FunnelBroadcastControl = (typeof FUNNEL_BROADCAST_CONTROLS)[number];

export type FunnelBroadcastRecipient = Readonly<{
  leadId: string;
  status: FunnelBroadcastRecipientStatus;
  replied: boolean;
}>;

export type FunnelBroadcast = Readonly<{
  id: string;
  status: FunnelBroadcastStatus;
  holdReason: FunnelBroadcastHoldReason | null;
  text: string;
  createdAt: string;
  total: number;
  counts: Readonly<Record<FunnelBroadcastRecipientStatus, number>>;
  replied: number;
  recipients: readonly FunnelBroadcastRecipient[];
}>;

export type FunnelBroadcastState = Readonly<{
  /** Выключатель рассылок (по умолчанию выключен). */
  enabled: boolean;
  /** Фоновый отправщик на сервере отзывался в последние минуты. */
  senderOnline: boolean;
  /** Канал WhatsApp сейчас проверен и может отправлять. */
  channelReady: boolean;
  dailyLimit: number;
  sentToday: number;
  /** Часы отправки по Бишкеку: [start, end). */
  windowStartHour: number;
  windowEndHour: number;
  /** Идущая или поставленная на паузу рассылка, иначе последняя за сутки. */
  broadcast: FunnelBroadcast | null;
}>;

export type FunnelBroadcastEligibility = Readonly<{
  /** Кому рассылка уйдёт. */
  leadIds: readonly string[];
  /** Ждут нашего ответа (последним писал клиент): им рассылка не уходит. */
  waitingLeadIds: readonly string[];
}>;

export type FunnelBroadcastCreateInput = Readonly<{
  leadIds: readonly string[];
  text: string;
  requestId: string;
}>;
export type FunnelBroadcastCreated = Readonly<{ broadcastId: string; queued: number; skipped: number }>;

export type FunnelBroadcastErrorCode =
  | "forbidden" | "disabled" | "sender_offline" | "busy" | "no_recipients" | "invalid" | "unavailable";

export type FunnelBroadcastResult<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false; code: FunnelBroadcastErrorCode }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Переводы строк — содержимое сообщения; прочие управляющие символы путь отправки отклоняет.
const UNSAFE_CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f]/;

/** Текст сообщения в том виде, в каком его отправят, или null, если отправить нельзя. */
export function normalizeFunnelBroadcastText(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\r\n?/g, "\n").trim();
  if (text.length === 0 || text.length > FUNNEL_BROADCAST_TEXT_LIMIT || UNSAFE_CONTROL.test(text)) return null;
  // «📎 имя.pdf» — подпись отправки файла: без подготовленного файла клиент получил бы только подпись.
  if (text.startsWith(QUICK_REPLY_FILE_PREFIX)) return null;
  return text;
}

type Row = Record<string, unknown>;
function isRow(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function uuid(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value.toLowerCase() : null;
}
function count(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}
function member<T extends string>(value: unknown, list: readonly T[]): T | null {
  return typeof value === "string" && (list as readonly string[]).includes(value) ? (value as T) : null;
}

function parseRecipient(value: unknown): FunnelBroadcastRecipient | null {
  if (!isRow(value)) return null;
  const leadId = uuid(value.lead_id);
  const status = member(value.status, FUNNEL_BROADCAST_RECIPIENT_STATUSES);
  return leadId && status ? { leadId, status, replied: value.replied === true } : null;
}

function parseBroadcast(value: unknown): FunnelBroadcast | null {
  if (!isRow(value)) return null;
  const id = uuid(value.id);
  const status = member(value.status, FUNNEL_BROADCAST_STATUSES);
  if (!id || !status || typeof value.text !== "string" || typeof value.created_at !== "string") return null;
  const rawCounts = isRow(value.counts) ? value.counts : {};
  const counts = Object.fromEntries(
    FUNNEL_BROADCAST_RECIPIENT_STATUSES.map((key) => [key, count(rawCounts[key])]),
  ) as Record<FunnelBroadcastRecipientStatus, number>;
  return {
    id,
    status,
    holdReason: member(value.hold_reason, FUNNEL_BROADCAST_HOLD_REASONS),
    text: value.text,
    createdAt: value.created_at,
    total: count(value.total),
    counts,
    replied: count(value.replied),
    recipients: (Array.isArray(value.recipients) ? value.recipients : [])
      .map(parseRecipient)
      .filter((row): row is FunnelBroadcastRecipient => row !== null),
  };
}

/** Терпимое чтение: лишние поля не мешают, без обязательных — null. */
export function parseFunnelBroadcastState(value: unknown): FunnelBroadcastState | null {
  if (!isRow(value) || typeof value.enabled !== "boolean") return null;
  const broadcast = value.broadcast === null || value.broadcast === undefined ? null : parseBroadcast(value.broadcast);
  if (value.broadcast !== null && value.broadcast !== undefined && broadcast === null) return null;
  return {
    enabled: value.enabled,
    senderOnline: value.sender_online === true,
    channelReady: value.channel_ready === true,
    dailyLimit: count(value.daily_limit),
    sentToday: count(value.sent_today),
    windowStartHour: count(value.window_start_hour),
    windowEndHour: count(value.window_end_hour),
    broadcast,
  };
}

export function parseFunnelBroadcastEligibility(value: unknown): FunnelBroadcastEligibility | null {
  if (!isRow(value) || !Array.isArray(value.lead_ids)) return null;
  const ids = (list: unknown[]) => list.map(uuid).filter((id): id is string => id !== null);
  return { leadIds: ids(value.lead_ids), waitingLeadIds: Array.isArray(value.waiting_lead_ids) ? ids(value.waiting_lead_ids) : [] };
}

export function parseFunnelBroadcastCreated(value: unknown): FunnelBroadcastCreated | null {
  if (!isRow(value)) return null;
  const broadcastId = uuid(value.broadcast_id);
  return broadcastId ? { broadcastId, queued: count(value.queued), skipped: count(value.skipped) } : null;
}
